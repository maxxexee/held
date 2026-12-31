/**
 * Cross-process file locks for the capsule store and release paths.
 *
 * A lock is a plain file created with O_EXCL that holds the owner pid. A lock
 * is removed when its owner process is gone or when it is older than the stale
 * limit, so a crashed process cannot block releases forever. The store lock
 * covers one read-modify-write. The release lock covers one whole release
 * check and can wait on network calls; it is shared by the web timer, cron,
 * open, cancel, and edit.
 */

import {
  closeSync,
  openSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";

export const RELEASE_LOCK_NAME = "release";

export class LockError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "LockError";
  }
}

const DEFAULT_STALE_MS = 30_000;
const DEFAULT_WAIT_MS = 2_000;
const DEFAULT_POLL_MS = 25;
const SYNC_POLL_MS = 10;
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

function sleepSync(ms) {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tryCreate(lockPath) {
  try {
    const fd = openSync(lockPath, "wx", 0o600);
    try {
      writeFileSync(fd, `${process.pid}\n`);
    } finally {
      closeSync(fd);
    }
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw new LockError(`cannot create lock ${lockPath}: ${error.message}`, { cause: error });
  }
}

function ownerAlive(lockPath) {
  try {
    const pid = Number(readFileSync(lockPath, "utf8").trim());
    if (!Number.isInteger(pid) || pid <= 0) return true;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error.code === "EPERM";
    }
  } catch {
    // The lock disappeared or cannot be read; let the mtime check decide.
    return true;
  }
}

function removeIfStale(lockPath, staleMs) {
  try {
    const info = statSync(lockPath);
    if (Date.now() - info.mtimeMs > staleMs || !ownerAlive(lockPath)) {
      unlinkSync(lockPath);
      return true;
    }
    return false;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw new LockError(`cannot inspect lock ${lockPath}: ${error.message}`, { cause: error });
  }
}

function releaseLock(lockPath) {
  try {
    unlinkSync(lockPath);
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw new LockError(`cannot release lock ${lockPath}: ${error.message}`, { cause: error });
    }
  }
}

/**
 * Runs one synchronous section while holding an exclusive lock file.
 *
 * @param {string} lockPath lock file path
 * @param {Function} fn synchronous work to run under the lock
 * @param {{ staleMs?: number, waitMs?: number, pollMs?: number }} [options] timing
 * @returns {*} return value of fn
 * @throws {LockError} when the lock cannot be created or the wait times out
 */
export function withLockSync(
  lockPath,
  fn,
  { staleMs = DEFAULT_STALE_MS, waitMs = DEFAULT_WAIT_MS, pollMs = SYNC_POLL_MS } = {},
) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (tryCreate(lockPath)) break;
    if (removeIfStale(lockPath, staleMs) && tryCreate(lockPath)) break;
    if (Date.now() >= deadline) {
      throw new LockError(`timed out waiting for lock ${lockPath}`);
    }
    sleepSync(Math.min(pollMs, Math.max(1, deadline - Date.now())));
  }
  try {
    return fn();
  } finally {
    releaseLock(lockPath);
  }
}

/**
 * Waits for an exclusive lock file and returns its release function.
 *
 * @param {string} lockPath lock file path
 * @param {{ staleMs?: number, waitMs?: number, pollMs?: number }} [options] timing
 * @returns {Promise<Function | null>} release function, or null when the wait ends
 */
export async function acquireLock(
  lockPath,
  { staleMs = DEFAULT_STALE_MS, waitMs = DEFAULT_WAIT_MS, pollMs = DEFAULT_POLL_MS } = {},
) {
  const deadline = Date.now() + waitMs;
  for (;;) {
    if (tryCreate(lockPath)) return () => releaseLock(lockPath);
    if (removeIfStale(lockPath, staleMs) && tryCreate(lockPath)) {
      return () => releaseLock(lockPath);
    }
    if (Date.now() >= deadline) return null;
    await sleep(Math.min(pollMs, Math.max(1, deadline - Date.now())));
  }
}

/**
 * Acquires a named lock next to the capsule store file. Test stores without a
 * file path have nothing to coordinate across processes, so the lock is a
 * no-op.
 *
 * @param {object} store capsule store, possibly without filePath
 * @param {string} name lock name, for example release
 * @param {{ staleMs?: number, waitMs?: number }} [options] timing
 * @returns {Promise<Function | null>} release function, or null when busy
 */
export async function acquireStoreLock(store, name, options) {
  if (typeof store?.filePath !== "string" || store.filePath === "") return () => {};
  return acquireLock(`${store.filePath}.${name}.lock`, options);
}
