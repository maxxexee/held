import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readTickStatus, recordTick, tickSummary } from "../src/tick-log.js";

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "held-tick-log-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const ISO = "2026-12-31T00:00:00.000Z";

test("an idle tick writes status but does not append to tick.log", async (t) => {
  const dataDir = tempDir(t);
  const result = { released: [], pending: 2, failed: [] };
  await recordTick({ dataDir, result, iso: ISO });
  assert.equal(existsSync(join(dataDir, "tick.log")), false);
  const status = await readTickStatus(dataDir);
  assert.equal(status.iso, ISO);
  assert.equal(status.pending, 2);
  assert.deepEqual(status.released, []);
  assert.deepEqual(status.failed, []);
});

test("a failed tick is logged with the capsule id and error", async (t) => {
  const dataDir = tempDir(t);
  const result = {
    released: [],
    pending: 1,
    failed: [{ id: "cap_bad", error: "resend is down" }],
  };
  await recordTick({ dataDir, result, iso: ISO });
  const log = readFileSync(join(dataDir, "tick.log"), "utf8");
  assert.match(log, /Tick 2026-12-31T00:00:00\.000Z: 0 released, 1 waiting, 1 failed\./);
  assert.match(log, /failed cap_bad: resend is down/);
  const status = await readTickStatus(dataDir);
  assert.deepEqual(status.failed, [{ id: "cap_bad", error: "resend is down" }]);
});

test("tick.log is trimmed after it passes the size limit", async (t) => {
  const dataDir = tempDir(t);
  const logPath = join(dataDir, "tick.log");
  const oldLines = Array.from({ length: 800 }, (_, index) => `old line ${index} ${"x".repeat(80)}`);
  writeFileSync(logPath, `${oldLines.join("\n")}\n`);
  const result = { released: ["cap_one"], pending: 0, failed: [] };
  await recordTick({ dataDir, result, iso: ISO });
  const size = statSync(logPath).size;
  assert.ok(size <= 64 * 1024, `log size ${size} should be bounded`);
  const log = readFileSync(logPath, "utf8");
  assert.match(log, /Tick 2026-12-31T00:00:00\.000Z: 1 released, 0 waiting, 0 failed\./);
  assert.doesNotMatch(log, /old line 0 /);
  assert.equal(tickSummary(result, ISO), "Tick 2026-12-31T00:00:00.000Z: 1 released, 0 waiting, 0 failed.");
});

test("a corrupt status file reads as null", async (t) => {
  const dataDir = tempDir(t);
  writeFileSync(join(dataDir, "tick-status.json"), "{oops");
  assert.equal(await readTickStatus(dataDir), null);
});
