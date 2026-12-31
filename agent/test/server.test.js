import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Buffer } from "node:buffer";
import { fakePinecone } from "./support.js";
import { PASSWORD, call, setup, signIn } from "./web-support.js";

test("serves the landing page, dashboard files, and assets only", async (t) => {
  const { base } = await setup(t);
  const home = await call(base, "/");
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-type"), /text\/html/);
  assert.match(home.text, /<title>Held<\/title>/);
  assert.match(home.headers.get("content-security-policy"), /default-src 'self'/);
  const dashboard = await call(base, "/dashboard");
  assert.equal(dashboard.status, 200);
  assert.match(dashboard.text, /Held dashboard/);
  assert.equal((await call(base, "/styles.css")).status, 200);
  assert.match((await call(base, "/styles.css")).headers.get("content-type"), /text\/css/);
  assert.equal((await call(base, "/main.js")).status, 200);
  assert.equal((await call(base, "/dashboard.css")).status, 200);
  assert.equal((await call(base, "/dashboard.js")).status, 200);
  assert.equal((await call(base, "/dashboard-view.js")).status, 200);
  assert.equal((await call(base, "/dashboard-memory.js")).status, 200);
  const asset = await call(base, "/assets/favicon.svg");
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get("content-type"), /image\/svg\+xml/);
  assert.equal((await call(base, "/secret.txt")).status, 404);
  assert.equal((await call(base, "/assets/..%2Fsecret.txt")).status, 404);
  assert.equal((await call(base, "/api/unknown")).status, 401);
});

test("sign-in requires the owner password and throttles repeated failures", async (t) => {
  const { base } = await setup(t);
  assert.deepEqual((await call(base, "/api/session")).json, { authenticated: false });
  assert.equal((await call(base, "/api/overview")).status, 401);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const failed = await call(base, "/api/login", {
      method: "POST",
      body: { password: "wrong-password-1" },
    });
    assert.equal(failed.status, 401);
    assert.equal(failed.json.error, "Wrong password.");
  }
  const blocked = await call(base, "/api/login", { method: "POST", body: { password: PASSWORD } });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get("set-cookie"), null);
});

test("signs in and returns capsules with counts and last tick", async (t) => {
  const { base, dataDir } = await setup(t);
  const cookie = await signIn(base);
  assert.match(cookie, /^held_session=/);
  const created = await call(base, "/api/capsules", {
    method: "POST",
    cookie,
    body: {
      mode: "send_later",
      subject: "Open in 2032",
      body: "Dear future",
      opensAt: "2032-01-01T00:00:00Z",
    },
  });
  assert.equal(created.status, 201);
  writeFileSync(
    join(dataDir, "tick.log"),
    "Tick old: 0 released.\nTick new: 0 released, 1 waiting, 0 failed.\n",
  );
  const overview = await call(base, "/api/overview", { cookie });
  assert.equal(overview.status, 200);
  assert.equal(overview.json.counts.held, 1);
  assert.equal(overview.json.nextOpening.subject, "Open in 2032");
  assert.equal(overview.json.lastTick, "Tick new: 0 released, 1 waiting, 0 failed.");
  assert.equal(overview.json.capsules[0].opensOn, "January 1, 2032");
  assert.equal((await call(base, "/api/session", { cookie })).json.authenticated, true);
  const logout = await call(base, "/api/logout", { method: "POST", cookie });
  assert.equal(logout.status, 200);
  assert.match(logout.headers.get("set-cookie"), /Max-Age=0/);
  assert.equal((await call(base, "/api/session", { cookie })).json.authenticated, false);
  assert.equal((await call(base, "/api/overview", { cookie })).status, 401);
});

test("shows failed releases from the latest tick status", async (t) => {
  const { base, dataDir } = await setup(t);
  const cookie = await signIn(base);
  const created = await call(base, "/api/capsules", {
    method: "POST",
    cookie,
    body: {
      mode: "send_later",
      subject: "Due letter",
      body: "Dear future",
      opensAt: "2032-01-01T00:00:00Z",
    },
  });
  const id = created.json.capsule.id;
  writeFileSync(
    join(dataDir, "tick-status.json"),
    JSON.stringify({
      iso: "2032-01-01T00:00:10.000Z",
      released: [],
      pending: 0,
      failed: [{ id, error: "resend is down" }],
    }),
  );
  const overview = await call(base, "/api/overview", { cookie });
  assert.equal(overview.status, 200);
  assert.deepEqual(overview.json.failures, [
    { id, subject: "Due letter", error: "resend is down" },
  ]);
  assert.match(overview.json.lastTick, /0 released, 0 waiting, 1 failed/);
});

test("seals a capsule with a file, denies early open, then releases it when due", async (t) => {
  const { base, runtime } = await setup(t);
  const cookie = await signIn(base);
  const fileBytes = Buffer.from("paper proof");
  const created = await call(base, "/api/capsules", {
    method: "POST",
    cookie,
    body: {
      mode: "send_later",
      subject: "Open in 2032",
      body: "Dear future",
      opensAt: "2032-01-01T00:00:00Z",
      file: { name: "letter.txt", base64: fileBytes.toString("base64") },
    },
  });
  assert.equal(created.status, 201);
  const id = created.json.capsule.id;
  assert.equal(created.json.capsule.fileCount, 1);
  assert.equal(created.json.capsule.status, "held");
  assert.equal(runtime.box.calls.uploads.length, 1);

  const early = await call(base, `/api/capsules/${id}/open`, { method: "POST", cookie });
  assert.equal(early.status, 200);
  assert.equal(early.json.kind, "denied");
  assert.match(early.json.message, /Not yet\. This capsule opens on January 1, 2032\./);
  assert.equal(runtime.resend.sent.length, 0);

  runtime.clock.set("2032-01-01T00:00:00Z");
  const opened = await call(base, `/api/capsules/${id}/open`, { method: "POST", cookie });
  assert.equal(opened.status, 200);
  assert.equal(opened.json.kind, "released");
  assert.equal(opened.json.capsule.status, "released");
  assert.equal(runtime.resend.sent.length, 1);
  assert.equal(runtime.resend.sent[0].attachments[0].filename, "letter.txt");

  const overview = await call(base, "/api/overview", { cookie });
  assert.equal(overview.json.counts.released, 1);
  assert.equal(overview.json.counts.held, 0);
});

test("validates new capsules and refuses dates in the past", async (t) => {
  const { base } = await setup(t);
  const cookie = await signIn(base);
  const cases = [
    [{ mode: "send_later", subject: "Old", body: "x", opensAt: "2020-01-01T00:00:00Z" }, 400, "future"],
    [{ mode: "send_later", subject: "", body: "x", opensAt: "2032-01-01T00:00:00Z" }, 400, "required"],
    [{ mode: "settle", subject: "Bet", body: "x", opensAt: "2032-01-01T00:00:00Z" }, 400, "proof"],
    [{ mode: "later", subject: "x", body: "x", opensAt: "2032-01-01T00:00:00Z" }, 400, "Pick"],
    [
      {
        mode: "send_later",
        subject: "x",
        body: "x",
        opensAt: "2032-01-01T00:00:00Z",
        file: { name: "note.txt", base64: "not base64!!" },
      },
      400,
      "base64",
    ],
  ];
  for (const [body, status, pattern] of cases) {
    const response = await call(base, "/api/capsules", { method: "POST", cookie, body });
    assert.equal(response.status, status);
    assert.match(response.json.error, new RegExp(pattern));
  }
  const wrongType = await call(base, "/api/capsules", {
    method: "POST",
    cookie,
    headers: { "Content-Type": "text/plain" },
    body: JSON.stringify({ mode: "send_later" }),
  });
  assert.equal(wrongType.status, 415);
  const badJson = await call(base, "/api/capsules", { method: "POST", cookie, body: "{oops" });
  assert.equal(badJson.status, 400);
});

test("settle opens only when the proof file is still in Box", async (t) => {
  const { base, runtime } = await setup(t);
  const cookie = await signIn(base);
  const created = await call(base, "/api/capsules", {
    method: "POST",
    cookie,
    body: {
      mode: "settle",
      subject: "The lake bet",
      body: "Proof or it waits.",
      opensAt: "2032-01-01T00:00:00Z",
      file: { name: "proof.txt", base64: Buffer.from("proof").toString("base64") },
    },
  });
  assert.equal(created.status, 201);
  const id = created.json.capsule.id;
  assert.equal(created.json.capsule.needsProof, true);
  runtime.clock.set("2032-01-01T00:00:00Z");
  runtime.box.stored.delete(`file_${runtime.box.stored.size}`);
  const missing = await call(base, `/api/capsules/${id}/open`, { method: "POST", cookie });
  assert.equal(missing.status, 200);
  assert.equal(missing.json.kind, "denied");
  assert.equal(runtime.resend.sent.length, 0);
});

test("cancels a held capsule and refuses a second cancel", async (t) => {
  const { base } = await setup(t);
  const cookie = await signIn(base);
  const created = await call(base, "/api/capsules", {
    method: "POST",
    cookie,
    body: {
      mode: "send_later",
      subject: "First draft",
      body: "Never mind.",
      opensAt: "2032-01-01T00:00:00Z",
    },
  });
  const id = created.json.capsule.id;
  const cancelled = await call(base, `/api/capsules/${id}/cancel`, { method: "POST", cookie });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.json.capsule.status, "cancelled");
  const again = await call(base, `/api/capsules/${id}/cancel`, { method: "POST", cookie });
  assert.equal(again.status, 409);
  const opened = await call(base, `/api/capsules/${id}/open`, { method: "POST", cookie });
  assert.equal(opened.json.kind, "cancelled");
  const missing = await call(base, "/api/capsules/cap_missing/open", { method: "POST", cookie });
  assert.equal(missing.status, 404);
});

test("saves a memory and answers a question from Pinecone", async (t) => {
  const matches = [
    { id: "mem_1", score: 0.912, text: "Simmer tomatoes, onion, and rosemary.", title: "Grandma soup" },
  ];
  const { base, runtime } = await setup(t, { pinecone: fakePinecone({ matches }) });
  const cookie = await signIn(base);
  const saved = await call(base, "/api/remember", {
    method: "POST",
    cookie,
    body: { title: "Grandma soup", text: "Simmer tomatoes, onion, and rosemary." },
  });
  assert.equal(saved.status, 201);
  assert.match(saved.json.memory.id, /^mem_/);
  assert.equal(saved.json.memory.indexed, true);
  assert.ok(runtime.pinecone.calls.some((entry) => entry.kind === "upsert"));
  const answer = await call(base, "/api/ask", {
    method: "POST",
    cookie,
    body: { question: "What is in Grandma soup?" },
  });
  assert.equal(answer.status, 200);
  assert.equal(answer.json.answer, "Grandma soup: Simmer tomatoes, onion, and rosemary.");
  assert.equal(answer.json.matches.length, 1);
  assert.equal(answer.json.matches[0].score, 0.912);
  const empty = await call(base, "/api/ask", { method: "POST", cookie, body: { question: " " } });
  assert.equal(empty.status, 400);
});

test("blocks cross-origin writes and missing sign-in", async (t) => {
  const { base } = await setup(t);
  const cookie = await signIn(base);
  const noCookie = await call(base, "/api/capsules", {
    method: "POST",
    body: { mode: "send_later", subject: "x", body: "x", opensAt: "2032-01-01T00:00:00Z" },
  });
  assert.equal(noCookie.status, 401);
  const crossOrigin = await call(base, "/api/capsules", {
    method: "POST",
    cookie,
    headers: { Origin: "https://evil.test" },
    body: { mode: "send_later", subject: "x", body: "x", opensAt: "2032-01-01T00:00:00Z" },
  });
  assert.equal(crossOrigin.status, 403);
});
