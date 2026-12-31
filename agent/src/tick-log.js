/**
 * Tick status and bounded event log. Every tick records the latest summary in
 * tick-status.json for the dashboard. tick.log only receives lines for a
 * release or a failure and is trimmed when it grows past the size limit, so
 * idle ticks do not grow disk use while the Sprite is awake.
 */

import { appendFile, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

const TICK_LOG_FILE = "tick.log";
const TICK_STATUS_FILE = "tick-status.json";
const MAX_TICK_LOG_BYTES = 64 * 1024;
const KEEP_TICK_LOG_LINES = 200;
const MAX_FAILURE_TEXT = 300;

/**
 * Builds the one-line tick summary shown in logs and the dashboard.
 *
 * @param {{ released: string[], pending: number, failed: object[] }} result tick result
 * @param {string} iso UTC time when the tick ran
 * @returns {string} summary line
 */
export function tickSummary(result, iso) {
  return (
    `Tick ${iso}: ${result.released.length} released, ` +
    `${result.pending} waiting, ${result.failed.length} failed.`
  );
}

async function writeStatus(dataDir, status) {
  const target = join(dataDir, TICK_STATUS_FILE);
  const tmp = `${target}.tmp`;
  await writeFile(tmp, `${JSON.stringify(status, null, 2)}\n`, { mode: 0o600 });
  await rename(tmp, target);
}

async function rotateLog(logPath) {
  let info;
  try {
    info = await stat(logPath);
  } catch (error) {
    if (error.code === "ENOENT") return;
    throw error;
  }
  if (info.size <= MAX_TICK_LOG_BYTES) return;
  const text = await readFile(logPath, "utf8");
  const lines = text.split("\n").filter(Boolean).slice(-KEEP_TICK_LOG_LINES);
  await writeFile(logPath, `${lines.join("\n")}\n`, { mode: 0o600 });
}

/**
 * Records one tick result. Writes the status file every time, and appends to
 * tick.log only when a capsule was released or a release failed.
 *
 * @param {{ dataDir: string, result: object, iso: string }} input data directory, tick result, time
 * @returns {Promise<void>}
 */
export async function recordTick({ dataDir, result, iso }) {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  await writeStatus(dataDir, { iso, ...result });
  if (result.released.length === 0 && result.failed.length === 0) return;
  const logPath = join(dataDir, TICK_LOG_FILE);
  const lines = [tickSummary(result, iso)];
  for (const failure of result.failed) {
    lines.push(`  failed ${failure.id}: ${String(failure.error).slice(0, MAX_FAILURE_TEXT)}`);
  }
  await appendFile(logPath, `${lines.join("\n")}\n`, { mode: 0o600 });
  await rotateLog(logPath);
}

/**
 * Reads the latest tick status file.
 *
 * @param {string} dataDir data directory holding tick-status.json
 * @returns {Promise<object | null>} status with iso, released, pending, failed, or null
 */
export async function readTickStatus(dataDir) {
  let text;
  try {
    text = await readFile(join(dataDir, TICK_STATUS_FILE), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  const valid =
    data !== null &&
    typeof data === "object" &&
    typeof data.iso === "string" &&
    Array.isArray(data.released) &&
    Array.isArray(data.failed) &&
    Number.isInteger(data.pending);
  return valid ? data : null;
}
