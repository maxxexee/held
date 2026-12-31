/**
 * Command line parser for the Held CLI. Unknown flags and missing option
 * values fail here, before any config or network work starts.
 */

export class ArgsError extends Error {
  constructor(message) {
    super(message);
    this.name = "ArgsError";
  }
}

export class CliError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "CliError";
  }
}

const REPEATABLE_OPTIONS = new Set(["file"]);

function optionName(flag) {
  return flag.replace(/^--/, "").replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
}

function setOption(options, flag, value) {
  const name = optionName(flag);
  if (name === "") throw new ArgsError(`invalid option: ${flag}`);
  if (REPEATABLE_OPTIONS.has(name)) {
    options[name] = [...(options[name] ?? []), value];
    return;
  }
  if (name in options) throw new ArgsError(`duplicate option: ${flag}`);
  options[name] = value;
}

/**
 * Splits argv into command, positionals, and options. `--` ends options.
 *
 * @param {string[]} argv arguments after the script name
 * @returns {{ command: string, positionals: string[], options: Record<string, string | string[]> }}
 * @throws {ArgsError} on a missing command, missing flag value, or duplicate option
 */
export function parseArgs(argv) {
  if (!Array.isArray(argv) || argv.length === 0) {
    throw new ArgsError("missing command. Try: held help");
  }
  const [command, ...rest] = argv;
  if (command.startsWith("-")) {
    throw new ArgsError("missing command. Try: held help");
  }
  const positionals = [];
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === "--") {
      positionals.push(...rest.slice(index + 1));
      break;
    }
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const value = rest[index + 1];
    if (value === undefined) throw new ArgsError(`missing value for ${arg}`);
    setOption(options, arg, value);
    index += 1;
  }
  return { command, positionals, options };
}
