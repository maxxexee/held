#!/usr/bin/env node
/**
 * Held dashboard server entry point. Serves the landing page and the owner
 * dashboard on one port. Requires HELD_DASHBOARD_PASSWORD and
 * HELD_SESSION_SECRET in the environment.
 */

import { loadConfig } from "../src/config.js";
import { createRuntime } from "../src/runtime.js";
import { startHeldServer } from "../src/web/server.js";
import { startAutoTick } from "../src/web/ticker.js";

try {
  const config = loadConfig(process.env);
  const runtime = createRuntime(config);
  const started = await startHeldServer({ runtime, config });
  startAutoTick({ runtime, dataDir: config.dataDir });
  process.stdout.write(`Held web server listening on ${started.url}\n`);
} catch (error) {
  process.stderr.write(`held-web: ${error?.message ?? String(error)}\n`);
  process.exitCode = 1;
}
