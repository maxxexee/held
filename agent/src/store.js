/**
 * Capsule store backed by one JSON file on the Sprite disk.
 *
 * File shape: { version: 1, capsules: [...] }. Writes go to a unique temp file
 * and rename over the real file, so a crash mid-write cannot leave a half
 * file. The file holds letter text, so it is created with mode 0600. Every
 * put holds a lock next to the file so two processes cannot lose an update.
 */

import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { LockError, withLockSync } from "./lock.js";

export class StoreError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "StoreError";
  }
}

export const STORE_VERSION = 1;
const STORE_FILE = "capsules.json";
const DIR_MODE = 0o700;
const FILE_MODE = 0o600;
const DEFAULT_LOCK_WAIT_MS = 5_000;

function readCapsules(filePath) {
  let text;
  try {
    text = readFileSync(filePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw new StoreError(`cannot read capsule store ${filePath}`, { cause: error });
  }
  if (text.trim() === "") return [];
  let data;
  try {
    data = JSON.parse(text);
  } catch (error) {
    throw new StoreError(`capsule store ${filePath} is not valid json`, { cause: error });
  }
  if (data?.version !== STORE_VERSION || !Array.isArray(data.capsules)) {
    throw new StoreError(`capsule store ${filePath} has an unexpected shape`);
  }
  return data.capsules;
}

function writeCapsules(filePath, capsules) {
  try {
    mkdirSync(dirname(filePath), { recursive: true, mode: DIR_MODE });
    const suffix = `${process.pid}.${randomBytes(4).toString("hex")}`;
    const tmpPath = `${filePath}.${suffix}.tmp`;
    const body = JSON.stringify({ version: STORE_VERSION, capsules }, null, 2);
    writeFileSync(tmpPath, `${body}\n`, { mode: FILE_MODE });
    renameSync(tmpPath, filePath);
  } catch (error) {
    throw new StoreError(`cannot write capsule store ${filePath}`, { cause: error });
  }
}

/**
 * Creates a store bound to `<dataDir>/capsules.json`.
 *
 * @param {string} dataDir directory that holds the capsule file
 * @param {{ lockWaitMs?: number }} [options] lock wait before a put fails busy
 * @returns {{ filePath: string, list: Function, get: Function, put: Function }} store
 * @throws {StoreError} when the directory is empty
 */
export function createStore(dataDir, { lockWaitMs = DEFAULT_LOCK_WAIT_MS } = {}) {
  if (typeof dataDir !== "string" || dataDir === "") {
    throw new StoreError("data directory is required");
  }
  const filePath = join(dataDir, STORE_FILE);
  const lockPath = `${filePath}.lock`;

  return {
    filePath,
    list: () => readCapsules(filePath),
    get: (id) => readCapsules(filePath).find((capsule) => capsule.id === id) ?? null,
    put(capsule) {
      try {
        mkdirSync(dirname(filePath), { recursive: true, mode: DIR_MODE });
        return withLockSync(
          lockPath,
          () => {
            const capsules = readCapsules(filePath);
            const index = capsules.findIndex((item) => item.id === capsule.id);
            if (index === -1) capsules.push(capsule);
            else capsules[index] = capsule;
            writeCapsules(filePath, capsules);
            return capsule;
          },
          { waitMs: lockWaitMs },
        );
      } catch (error) {
        if (error instanceof LockError) {
          throw new StoreError(`capsule store ${filePath} is busy: ${error.message}`, {
            cause: error,
          });
        }
        throw error;
      }
    },
  };
}
