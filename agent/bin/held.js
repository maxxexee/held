#!/usr/bin/env node
/**
 * Held CLI entry point. Run `held help` for commands.
 */

import { runCli } from "../src/cli.js";

const exitCode = await runCli(process.argv.slice(2));
process.exitCode = exitCode;
