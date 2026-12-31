import test from "node:test";
import assert from "node:assert/strict";
import { fakeResend } from "./support.js";
import { call, setup } from "./web-support.js";

function demoCookie(response) {
  const header = response.headers.get("set-cookie") ?? "";
  assert.match(header, /held_demo=/);
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Lax/);
  return header.split(";")[0];
}

async function demoSession(base) {
  const response = await call(base, "/api/demo/state");
  assert.equal(response.status, 200);
  return { cookie: demoCookie(response), state: response.json };
}

test("serves the public demo page and seeded state without owner data", async (t) => {
  const { base } = await setup(t);
  const page = await call(base, "/demo");
  assert.equal(page.status, 200);
  assert.match(page.text, /judge demo/i);
  const { cookie, state } = await demoSession(base);
  assert.ok(cookie.startsWith("held_demo="));
  assert.equal(state.sample, true);
  assert.deepEqual(state.counts, { held: 2, released: 1, cancelled: 1 });
  assert.equal(state.memories.length, 3);
  assert.ok(state.history.some((event) => event.kind === "failed"));
  assert.equal(state.capsules.some((capsule) => capsule.to === "owner@example.com"), false);
  const text = JSON.stringify(state);
  assert.equal(text.includes("owner@example.com"), false);
  assert.equal(text.includes("oshosamuel86"), false);
  assert.equal((await call(base, "/api/overview")).status, 401);
});

test("denies an early open with the real rule message", async (t) => {
  const { base, runtime } = await setup(t);
  const { cookie } = await demoSession(base);
  const response = await call(base, "/api/demo/capsules/demo_open_2032/open", {
    method: "POST",
    cookie,
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.result.kind, "denied");
  assert.match(response.json.result.message, /Not yet\. This capsule opens on January 1, 2032\./);
  assert.equal(runtime.resend.sent.length, 0);
});

test("opens a demo capsule in the demo inbox without sending email", async (t) => {
  const { base, runtime } = await setup(t);
  const { cookie } = await demoSession(base);
  const created = await call(base, "/api/demo/capsules", {
    method: "POST",
    cookie,
    body: { subject: "Dear me,", body: "Hello from the demo.", when: "now" },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.result.kind, "released");
  assert.match(created.json.result.message, /No email was sent/);
  assert.equal(runtime.resend.sent.length, 0);
  const released = created.json.state.capsules.find(
    (capsule) => capsule.subject === "Dear me," && capsule.own,
  );
  assert.equal(released.status, "released");
  assert.equal(released.to, "demo inbox");
});

test("emails a demo capsule when the judge gives an address and hides it", async (t) => {
  const resend = fakeResend();
  const { base } = await setup(t, { resend });
  const { cookie } = await demoSession(base);
  const created = await call(base, "/api/demo/capsules", {
    method: "POST",
    cookie,
    body: {
      subject: "Judge note",
      body: "This one should arrive by email.",
      email: "judge@example.com",
      when: "now",
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.result.kind, "released");
  assert.match(created.json.result.message, /Check your inbox/);
  assert.equal(resend.sent.length, 1);
  assert.equal(resend.sent[0].to, "judge@example.com");
  assert.equal(resend.sent[0].subject, "Judge note");
  assert.equal(JSON.stringify(created.json).includes("judge@example.com"), false);
  const state = await call(base, "/api/demo/state", { cookie });
  assert.equal(state.text.includes("judge@example.com"), false);
  const own = state.json.capsules.find((capsule) => capsule.subject === "Judge note");
  assert.equal(own.to, "your email");
});

test("holds a one-minute capsule, denies early open, and sends when due", async (t) => {
  const resend = fakeResend();
  const { base, runtime } = await setup(t, { resend });
  const { cookie } = await demoSession(base);
  const created = await call(base, "/api/demo/capsules", {
    method: "POST",
    cookie,
    body: {
      subject: "Wait for it",
      body: "Released one minute later.",
      email: "judge@example.com",
      when: "minute",
    },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.result.kind, "held");
  const id = created.json.result.capsule.id;
  const early = await call(base, `/api/demo/capsules/${id}/open`, {
    method: "POST",
    cookie,
  });
  assert.equal(early.json.result.kind, "denied");
  assert.equal(resend.sent.length, 0);
  runtime.clock.set("2026-12-26T12:01:05Z");
  const state = await call(base, "/api/demo/state", { cookie });
  assert.equal(state.status, 200);
  assert.equal(resend.sent.length, 1);
  assert.equal(resend.sent[0].to, "judge@example.com");
  const opened = state.json.capsules.find((capsule) => capsule.id === id);
  assert.equal(opened.status, "released");
  assert.match(state.json.lastTick, /1 released/);
});

test("keeps a failed email capsule held and records the failure", async (t) => {
  const resend = fakeResend({ failOnSubject: "Break the mail" });
  const { base } = await setup(t, { resend });
  const { cookie } = await demoSession(base);
  const created = await call(base, "/api/demo/capsules", {
    method: "POST",
    cookie,
    body: {
      subject: "Break the mail",
      body: "This send fails.",
      email: "judge@example.com",
      when: "now",
    },
  });
  assert.equal(created.status, 502);
  assert.match(created.json.error, /stayed held/);
  const state = await call(base, "/api/demo/state", { cookie });
  const own = state.json.capsules.find((capsule) => capsule.subject === "Break the mail");
  assert.equal(own.status, "held");
  assert.ok(state.json.history.some((event) => event.kind === "failed" && event.subject === "Break the mail"));
});

test("cancels a judge capsule and validates demo input", async (t) => {
  const { base } = await setup(t);
  const { cookie } = await demoSession(base);
  const created = await call(base, "/api/demo/capsules", {
    method: "POST",
    cookie,
    body: { subject: "Draft", body: "Never mind.", when: "minute" },
  });
  const id = created.json.result.capsule.id;
  const cancelled = await call(base, `/api/demo/capsules/${id}/cancel`, {
    method: "POST",
    cookie,
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.json.result.kind, "cancelled");
  const cases = [
    [{ subject: "x", body: "x", email: "not-an-email", when: "now" }, 400],
    [{ subject: "", body: "x", when: "now" }, 400],
    [{ subject: "x", body: "x", when: "later" }, 400],
  ];
  for (const [body, status] of cases) {
    const response = await call(base, "/api/demo/capsules", { method: "POST", cookie, body });
    assert.equal(response.status, status);
  }
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const sent = await call(base, "/api/demo/capsules", {
      method: "POST",
      cookie,
      body: { subject: `Email ${attempt}`, body: "x", email: "a@b.co", when: "minute" },
    });
    assert.equal(sent.status, 201);
  }
  const limited = await call(base, "/api/demo/capsules", {
    method: "POST",
    cookie,
    body: { subject: "One more", body: "x", email: "a@b.co", when: "minute" },
  });
  assert.equal(limited.status, 429);
});

test("answers demo memory questions locally and blocks cross-origin writes", async (t) => {
  const { base, runtime } = await setup(t);
  const { cookie } = await demoSession(base);
  const answer = await call(base, "/api/demo/ask", {
    method: "POST",
    cookie,
    body: { question: "What is in Grandma soup?" },
  });
  assert.equal(answer.status, 200);
  assert.match(answer.json.answer, /Grandma soup/);
  assert.ok(answer.json.matches.length > 0);
  assert.equal(runtime.pinecone.calls.length, 0);
  const empty = await call(base, "/api/demo/ask", {
    method: "POST",
    cookie,
    body: { question: "zebra quantum" },
  });
  assert.deepEqual(empty.json.matches, []);
  assert.match(empty.json.answer, /could not find/);
  const blocked = await call(base, "/api/demo/capsules", {
    method: "POST",
    cookie,
    headers: { Origin: "https://evil.test" },
    body: { subject: "x", body: "x", when: "now" },
  });
  assert.equal(blocked.status, 403);
});
