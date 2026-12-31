#!/usr/bin/env node
/**
 * Scheduled tick entry point for the five-minute cron fallback. Uses the same
 * release lock and bounded tick log as the web timer.
 */

import { loadConfig } from "../src/config.js";
import { createRuntime } from "../src/runtime.js";
import { tick } from "../src/release.js";
import { recordTick, tickSummary } from "../src/tick-log.js";

try {
  const config = loadConfig(process.env);
  const runtime = createRuntime(config);
  const result = await tick(runtime);
  if (!result) {
    process.stdout.write("Tick skipped: another release check is running.\n");
  } else {
    const iso = runtime.clock.nowIso();
    await recordTick({ dataDir: config.dataDir, result, iso });
    process.stdout.write(`${tickSummary(result, iso)}\n`);
    for (const failure of result.failed) {
      process.stderr.write(`  failed ${failure.id}: ${failure.error}\n`);
    }
    if (result.failed.length > 0) process.exitCode = 1;
  }
} catch (error) {
  process.stderr.write(`held-tick: ${error?.message ?? String(error)}\n`);
  process.exitCode = 1;
}
