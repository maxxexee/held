import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../src/cli.js";
import { fakeRuntime } from "./support.js";

function collector({ stdin = "letter from stdin" } = {}) {
  const out = [];
  const err = [];
  return {
    out,
    err,
    io: {
      stdout: (line) => out.push(String(line)),
      stderr: (line) => err.push(String(line)),
      readStdin: async () => stdin,
    },
  };
}

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "held-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function tempFile(t, dir, name, content) {
  const filePath = join(dir, name);
  writeFileSync(filePath, content);
  return filePath;
}

test("help prints usage and demo runs the three beats without config", async () => {
  const help = collector();
  assert.equal(await runCli(["help"], help.io), 0);
  assert.match(help.out[0], /^Held: hold it until it matters\./);
  assert.equal(help.err.length, 0);

  const demo = collector();
  assert.equal(await runCli(["demo"], demo.io), 0);
  const text = demo.out.join("\n");
  assert.match(text, /Beat 1 \(December 26, 2026\): seal it/);
  assert.match(text, /Beat 2 \(June 15, 2028\): try to open it early/);
  assert.match(text, /Not yet\. This capsule opens on January 1, 2032\./);
  assert.match(text, /Held tick: 1 released, 0 waiting, 0 failed\./);
  assert.match(text, /Capsule cap_demo01 is now released\./);
  assert.equal(demo.err.length, 0);
});

test("send-later reads a letter from stdin, denies early, then opens after edit", async () => {
  const runtime = fakeRuntime();
  const send = collector({ stdin: "Dear future" });
  const sendCode = await runCli(
    ["send-later", "--date", "2032-01-01T00:00:00Z", "--subject", "Open in 2032", "--body", "-"],
    send.io,
    { runtime },
  );
  assert.equal(sendCode, 0);
  assert.equal(send.err.length, 0);
  assert.match(send.out[0], /^Locked cap_[0-9a-f]+\. Opens on January 1, 2032\.$/);
  const capsule = runtime.store.list()[0];
  assert.equal(capsule.body, "Dear future");
  assert.equal(capsule.to, "owner@example.com");

  const early = collector();
  assert.equal(await runCli(["open", capsule.id], early.io, { runtime }), 0);
  assert.equal(
    early.out[0],
    "Not yet. This capsule opens on January 1, 2032. " +
      "Reply EDIT to change the date or CANCEL to delete it.",
  );
  assert.equal(runtime.resend.sent.length, 0);

  const edit = collector();
  assert.equal(
    await runCli(["edit", capsule.id, "--date", "2026-12-27T00:00:00Z"], edit.io, { runtime }),
    0,
  );
  assert.match(edit.out[0], /Now opens on December 27, 2026\./);
  runtime.clock.set("2026-12-27T00:00:00Z");
  const opened = collector();
  assert.equal(await runCli(["open", capsule.id], opened.io, { runtime }), 0);
  assert.equal(opened.out[0], "Opened. Sent to owner@example.com.");
  assert.equal(runtime.resend.sent.length, 1);
  assert.equal(runtime.resend.sent[0].text, "Dear future");
});

test("send-later uploads each --file to Box and honours --to", async (t) => {
  const runtime = fakeRuntime();
  const filePath = tempFile(t, tempDir(t), "letter.txt", "attached letter");
  const c = collector();
  const code = await runCli(
    [
      "send-later",
      "--date",
      "2032-01-01T00:00:00Z",
      "--subject",
      "For you",
      "--body",
      "Hello",
      "--to",
      "friend@example.com",
      "--file",
      filePath,
    ],
    c.io,
    { runtime },
  );
  assert.equal(code, 0);
  const capsule = runtime.store.list()[0];
  assert.equal(capsule.to, "friend@example.com");
  assert.equal(capsule.boxFileIds.length, 1);
  assert.equal(runtime.box.calls.uploads[0].name, "letter.txt");
  const stored = runtime.box.stored.get(capsule.boxFileIds[0]);
  assert.equal(new TextDecoder().decode(stored.bytes), "attached letter");
  assert.equal(stored.contentType, "text/plain");
});

test("settle needs exactly one --file proof and releases through tick", async (t) => {
  const runtime = fakeRuntime();
  const missing = collector();
  const badCode = await runCli(
    ["settle", "--date", "2032-01-01T00:00:00Z", "--subject", "Bet", "--body", "I win"],
    missing.io,
    { runtime },
  );
  assert.equal(badCode, 1);
  assert.match(missing.err[0], /settle needs exactly one --file proof/);

  const proof = tempFile(t, tempDir(t), "proof.txt", "proof");
  const created = collector();
  const code = await runCli(
    [
      "settle",
      "--date",
      "2032-01-01T00:00:00Z",
      "--subject",
      "Bet",
      "--body",
      "I win",
      "--file",
      proof,
    ],
    created.io,
    { runtime },
  );
  assert.equal(code, 0);
  assert.match(created.out[0], /Opens on January 1, 2032 if the proof stays in Box\./);
  const capsule = runtime.store.list()[0];
  runtime.clock.set("2032-01-01T00:00:00Z");
  const ticked = collector();
  assert.equal(await runCli(["tick"], ticked.io, { runtime }), 0);
  assert.match(
    ticked.out[0],
    /Tick 2032-01-01T00:00:00\.000Z: 1 released, 0 waiting, 0 failed\./,
  );
  assert.equal(runtime.store.get(capsule.id).status, "released");
});

test("tick reports failed releases on stderr and exits 1", async () => {
  const runtime = fakeRuntime({
    resend: {
      sent: [],
      async sendEmail() {
        throw new Error("resend is down");
      },
    },
  });
  const send = collector();
  assert.equal(
    await runCli(
      ["send-later", "--date", "2032-01-01T00:00:00Z", "--subject", "Due", "--body", "Hi"],
      send.io,
      { runtime },
    ),
    0,
  );
  runtime.clock.set("2032-01-01T00:00:00Z");
  const ticked = collector();
  assert.equal(await runCli(["tick"], ticked.io, { runtime }), 1);
  assert.match(ticked.out[0], /: 0 released, 0 waiting, 1 failed\./);
  assert.match(ticked.err[0], /failed cap_[0-9a-f]+: resend is down/);
});

test("cancel stops release, open exits 1, and list shows capsule state", async () => {
  const runtime = fakeRuntime();
  const send = collector();
  assert.equal(
    await runCli(
      ["send-later", "--date", "2032-01-01T00:00:00Z", "--subject", "Note", "--body", "Hi"],
      send.io,
      { runtime },
    ),
    0,
  );
  const id = runtime.store.list()[0].id;

  const empty = collector();
  assert.equal(await runCli(["list"], empty.io, { runtime: fakeRuntime() }), 0);
  assert.equal(empty.out[0], "No capsules yet.");

  const cancel = collector();
  assert.equal(await runCli(["cancel", id], cancel.io, { runtime }), 0);
  assert.equal(cancel.out[0], `Cancelled ${id}. It will not be sent.`);
  assert.equal(runtime.store.get(id).status, "cancelled");

  const opened = collector();
  assert.equal(await runCli(["open", id], opened.io, { runtime }), 1);
  assert.match(opened.out[0], /was cancelled/);

  const list = collector();
  assert.equal(await runCli(["list"], list.io, { runtime }), 0);
  assert.match(
    list.out[0],
    new RegExp(`^${id}  cancelled  send_later opens January 1, 2032  Note -> owner@example\\.com$`),
  );
});

test("forget removes a memory and export prints or writes the store", async (t) => {
  const runtime = fakeRuntime();
  const forgot = collector();
  assert.equal(await runCli(["forget", "mem_1"], forgot.io, { runtime }), 0);
  assert.equal(forgot.out[0], "Forgot mem_1. Search will not return it. The Box file stays.");
  assert.deepEqual(runtime.pinecone.calls[0], { kind: "delete", ids: ["mem_1"] });
  const noId = collector();
  assert.equal(await runCli(["forget"], noId.io, { runtime }), 1);
  assert.match(noId.err[0], /forget needs a memory id/);

  const send = collector();
  assert.equal(
    await runCli(
      ["send-later", "--date", "2032-01-01T00:00:00Z", "--subject", "Backup", "--body", "Hi"],
      send.io,
      { runtime },
    ),
    0,
  );
  const printed = collector();
  assert.equal(await runCli(["export"], printed.io, { runtime }), 0);
  const data = JSON.parse(printed.out.join("\n"));
  assert.equal(data.version, 1);
  assert.equal(data.capsules.length, 1);
  assert.equal(data.capsules[0].subject, "Backup");

  const outPath = tempFile(t, tempDir(t), "capsules-backup.json", "");
  const written = collector();
  assert.equal(await runCli(["export", "--out", outPath], written.io, { runtime }), 0);
  assert.match(written.out[0], /Exported 1 capsule\(s\) to /);
  const saved = JSON.parse(readFileSync(outPath, "utf8"));
  assert.equal(saved.capsules[0].id, data.capsules[0].id);
});

test("usage errors exit 1 with one stderr line", async () => {
  const unknown = collector();
  assert.equal(await runCli(["bogus"], unknown.io), 1);
  assert.equal(unknown.err[0], "held: unknown command: bogus. Try: held help");

  const runtime = fakeRuntime();
  const badFlag = collector();
  assert.equal(
    await runCli(
      ["send-later", "--date", "2032-01-01T00:00:00Z", "--subject", "x", "--body", "y", "--nope", "z"],
      badFlag.io,
      { runtime },
    ),
    1,
  );
  assert.match(badFlag.err[0], /send-later does not take --nope/);

  const noId = collector();
  assert.equal(await runCli(["open"], noId.io, { runtime }), 1);
  assert.match(noId.err[0], /open needs a capsule id/);

  const noConfig = collector();
  noConfig.io.env = {};
  assert.equal(await runCli(["tick"], noConfig.io), 1);
  assert.match(noConfig.err[0], /missing env: HELD_BOX_CONN/);
});
