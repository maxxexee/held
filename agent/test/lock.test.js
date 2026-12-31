import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LockError, acquireLock, withLockSync } from "../src/lock.js";

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "held-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("withLockSync excludes a second holder and removes the lock file", (t) => {
  const lockPath = join(tempDir(t), "store.lock");
  let innerError = null;
  withLockSync(lockPath, () => {
    assert.equal(existsSync(lockPath), true);
    try {
      withLockSync(lockPath, () => {}, { waitMs: 0 });
    } catch (error) {
      innerError = error;
    }
  });
  assert.ok(innerError instanceof LockError);
  assert.match(innerError.message, /timed out waiting for lock/);
  assert.equal(existsSync(lockPath), false);
});

test("acquireLock returns null while held and works after release", async (t) => {
  const lockPath = join(tempDir(t), "release.lock");
  const release = await acquireLock(lockPath, { waitMs: 0 });
  assert.equal(typeof release, "function");
  assert.equal(await acquireLock(lockPath, { waitMs: 0 }), null);
  release();
  assert.equal(existsSync(lockPath), false);
  const again = await acquireLock(lockPath, { waitMs: 0 });
  assert.equal(typeof again, "function");
  again();
});

test("a lock left by a dead process is cleared at once", async (t) => {
  const lockPath = join(tempDir(t), "dead.lock");
  writeFileSync(lockPath, "999999\n");
  const release = await acquireLock(lockPath, { waitMs: 0 });
  assert.equal(typeof release, "function");
  release();
});

test("a lock with an old mtime is treated as stale", async (t) => {
  const lockPath = join(tempDir(t), "old.lock");
  writeFileSync(lockPath, `${process.pid}\n`);
  const old = new Date(Date.now() - 60_000);
  utimesSync(lockPath, old, old);
  const release = await acquireLock(lockPath, { waitMs: 0, staleMs: 10_000 });
  assert.equal(typeof release, "function");
  release();
});
