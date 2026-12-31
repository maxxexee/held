import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { manualClock } from "../src/clock.js";
import { MODE_SEND_LATER, createCapsule, sendLaterRule } from "../src/capsules.js";
import { fakeBox, fakeResend, memoryStore } from "./support.js";
import { startAutoTick } from "../src/web/ticker.js";

const DUE_ISO = "2026-12-31T00:00:02Z";

async function waitForLog(dataDir, pattern, attempts = 60) {
  for (let i = 0; i < attempts; i += 1) {
    try {
      const text = readFileSync(join(dataDir, "tick.log"), "utf8");
      if (pattern.test(text)) return text;
    } catch {
      // tick.log appears after the first check finishes
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("tick.log never matched");
}

test("auto tick releases a due capsule and writes a tick line", async (t) => {
  const dataDir = mkdtempSync(join(tmpdir(), "held-auto-tick-"));
  t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const clock = manualClock(DUE_ISO);
  const store = memoryStore();
  const resend = fakeResend();
  const runtime = {
    store,
    clock,
    box: fakeBox(),
    resend,
    email: { from: "held@demo.test", to: "owner@example.com" },
  };
  const capsule = createCapsule(
    { store, clock },
    {
      to: "owner@example.com",
      subject: "Dear future",
      body: "Unlocks in two minutes",
      mode: MODE_SEND_LATER,
      rule: sendLaterRule(DUE_ISO),
    },
  );
  const ticker = startAutoTick({ runtime, dataDir, intervalMs: 60_000, logger: { error: () => {} } });
  const log = await waitForLog(dataDir, /1 released, 0 waiting, 0 failed\./);
  ticker.stop();
  assert.equal(store.get(capsule.id).status, "released");
  assert.equal(resend.sent.length, 1);
  assert.match(log, /^Tick 2026-12-31T00:00:02\.000Z: 1 released, 0 waiting, 0 failed\.$/m);
});
