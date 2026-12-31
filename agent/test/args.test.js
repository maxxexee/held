import test from "node:test";
import assert from "node:assert/strict";
import { parseArgs, ArgsError } from "../src/args.js";

test("parseArgs splits command, repeatable options, and positionals", () => {
  const parsed = parseArgs([
    "send-later",
    "--date",
    "2032-01-01T00:00:00Z",
    "--file",
    "a.txt",
    "--file",
    "b.txt",
    "extra",
  ]);
  assert.equal(parsed.command, "send-later");
  assert.deepEqual(parsed.options.date, "2032-01-01T00:00:00Z");
  assert.deepEqual(parsed.options.file, ["a.txt", "b.txt"]);
  assert.deepEqual(parsed.positionals, ["extra"]);
});

test("parseArgs converts kebab option names to camelCase", () => {
  const parsed = parseArgs(["ask", "why?", "--top-k", "2"]);
  assert.equal(parsed.options.topK, "2");
  assert.deepEqual(parsed.positionals, ["why?"]);
});

test("parseArgs takes everything after -- as positionals", () => {
  const parsed = parseArgs(["ask", "--top-k", "1", "--", "--not-an-option"]);
  assert.deepEqual(parsed.positionals, ["--not-an-option"]);
  assert.equal(parsed.options.topK, "1");
});

test("parseArgs rejects missing commands, missing values, and duplicate options", () => {
  assert.throws(() => parseArgs([]), ArgsError);
  assert.throws(() => parseArgs(["--help"]), /missing command/);
  assert.throws(() => parseArgs(["tick", "--date"]), /missing value for --date/);
  assert.throws(() => parseArgs(["open", "--date", "a", "--date", "b"]), /duplicate option: --date/);
});
