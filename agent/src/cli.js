/**
 * Held CLI entry logic: handle help and demo, parse argv, wire the live
 * runtime, and turn thrown errors into one stderr line and exit code 1.
 */

import { parseArgs, CliError } from "./args.js";
import { USAGE } from "./usage.js";
import { loadConfig } from "./config.js";
import { createRuntime } from "./runtime.js";
import { COMMANDS } from "./commands.js";
import { runDemo } from "./demo.js";

function defaultIo() {
  return {
    stdout: (line) => process.stdout.write(`${line}\n`),
    stderr: (line) => process.stderr.write(`${line}\n`),
    env: process.env,
    readStdin: async () => {
      const chunks = [];
      for await (const chunk of process.stdin) chunks.push(chunk);
      return Buffer.concat(chunks).toString("utf8");
    },
  };
}

function describeError(error) {
  const parts = [error?.message ?? String(error)];
  for (let cause = error?.cause; cause && parts.length < 3; cause = cause.cause) {
    if (cause.message) parts.push(`cause: ${cause.message}`);
  }
  return parts.join("; ");
}

/**
 * Runs one CLI command and returns the process exit code. Errors print one
 * line to stderr and return 1 instead of throwing.
 *
 * @param {string[]} argv arguments after the script name
 * @param {object} [io] output, env, and stdin seams
 * @param {(line: string) => void} [io.stdout] line writer
 * @param {(line: string) => void} [io.stderr] line writer
 * @param {object} [io.env] environment map
 * @param {() => Promise<string>} [io.readStdin] stdin reader
 * @param {{ config?: object, runtime?: object }} [overrides] test seams that skip config loading
 * @returns {Promise<number>} 0 on success, 1 on any failure
 */
export async function runCli(argv, io = defaultIo(), overrides = {}) {
  try {
    const first = Array.isArray(argv) ? argv[0] : undefined;
    if (first === "help" || first === "--help" || first === "-h") {
      io.stdout(USAGE);
      return 0;
    }
    if (first === "demo") return await runDemo(io);
    const { command, positionals, options } = parseArgs(argv);
    if (!Object.hasOwn(COMMANDS, command)) {
      throw new CliError(`unknown command: ${command}. Try: held help`);
    }
    const runtime =
      overrides.runtime ?? createRuntime(overrides.config ?? loadConfig(io.env ?? process.env));
    return await COMMANDS[command]({ runtime, positionals, options, io });
  } catch (error) {
    io.stderr(`held: ${describeError(error)}`);
    return 1;
  }
}
