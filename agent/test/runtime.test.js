import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../src/config.js";
import { createRuntime } from "../src/runtime.js";

test("createRuntime wires every provider from a loaded config", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "held-runtime-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const config = loadConfig({
    HELD_BOX_CONN: "box_1",
    HELD_RESEND_CONN: "resend_1",
    HELD_PINECONE_CONN: "pinecone_1",
    HELD_DEEPGRAM_CONN: "dg_1",
    HELD_FROM_EMAIL: "Held <held@demo.test>",
    HELD_TO_EMAIL: "owner@example.com",
    HELD_DATA_DIR: dir,
  });
  const runtime = createRuntime(config);
  assert.equal(typeof runtime.box.uploadFile, "function");
  assert.equal(typeof runtime.resend.sendEmail, "function");
  assert.equal(typeof runtime.pinecone.search, "function");
  assert.equal(typeof runtime.deepgram.transcribe, "function");
  assert.equal(typeof runtime.deepgram.speak, "function");
  assert.equal(typeof runtime.clock.nowMs(), "number");
  assert.equal(runtime.email.to, "owner@example.com");
  assert.deepEqual(runtime.store.list(), []);
});
