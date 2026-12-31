/**
 * Fast release loop for the web service. The held-tick automation checks every
 * five minutes; while the server is awake this timer checks more often so a
 * capsule that opens within minutes lands close to its time. The release lock
 * inside `tick` makes a web check and a cron check take turns.
 */

import { tick } from "../release.js";
import { recordTick } from "../tick-log.js";

const DEFAULT_INTERVAL_MS = 10_000;

/**
 * Starts the interval timer and runs one check at once. Errors are logged and
 * never stop the timer. The timer is unref'd so it cannot hold the process up.
 *
 * @param {{ runtime: object, dataDir: string, intervalMs?: number, logger?: object }} options
 * @returns {{ stop: Function }} handle with a stop function
 */
export function startAutoTick({
  runtime,
  dataDir,
  intervalMs = DEFAULT_INTERVAL_MS,
  logger = console,
}) {
  let running = false;

  async function runOnce() {
    if (running) return;
    running = true;
    try {
      const result = await tick(runtime);
      if (result) await recordTick({ dataDir, result, iso: runtime.clock.nowIso() });
    } catch (error) {
      logger.error(`[held-web] auto tick: ${error.message}`);
    } finally {
      running = false;
    }
  }

  const timer = setInterval(runOnce, intervalMs);
  timer.unref();
  runOnce();
  return { stop: () => clearInterval(timer) };
}
