import test from "node:test";
import assert from "node:assert/strict";
import {
  parseRule,
  evaluateRule,
  dateReady,
  ruleDate,
  withRuleDate,
  formatUtcDate,
  RuleError,
} from "../src/rules.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const DUE_ISO = "2032-01-01T00:00:00Z";
const DUE_MS = Date.parse(DUE_ISO);

function facts(nowMs, fileIds = [], fileNames = []) {
  return { nowMs, presentFileIds: new Set(fileIds), presentFileNames: new Set(fileNames) };
}

function settleRule(proofId = "file_7") {
  return parseRule({
    type: "all",
    rules: [
      { type: "on_date", date: DUE_ISO },
      { type: "file_present", fileId: proofId },
    ],
  });
}

test("on_date opens exactly at the date and stays open after", () => {
  const rule = parseRule({ type: "on_date", date: DUE_ISO });
  assert.equal(evaluateRule(rule, facts(DUE_MS - 1)), false);
  assert.equal(evaluateRule(rule, facts(DUE_MS)), true);
  assert.equal(evaluateRule(rule, facts(DUE_MS + DAY_MS)), true);
});

test("file_present checks membership in the Box listing", () => {
  const rule = parseRule({ type: "file_present", fileId: "file_7" });
  assert.equal(evaluateRule(rule, facts(DUE_MS, [])), false);
  assert.equal(evaluateRule(rule, facts(DUE_MS, ["file_7"])), true);
});

test("file_present matches by file name when the id changed", () => {
  const rule = parseRule({ type: "file_present", fileId: "file_7", fileName: "proof.txt" });
  assert.equal(evaluateRule(rule, facts(DUE_MS, [], [])), false);
  assert.equal(evaluateRule(rule, facts(DUE_MS, [], ["proof.txt"])), true);
  assert.equal(evaluateRule(rule, facts(DUE_MS, ["other"], ["other.txt"])), false);
  assert.throws(
    () => parseRule({ type: "file_present", fileId: "file_7", fileName: " " }),
    /fileName must be a non-empty string/,
  );
});

test("dateReady checks dates only and ignores file presence", () => {
  const rule = settleRule();
  assert.equal(dateReady(rule, DUE_MS - 1), false);
  assert.equal(dateReady(rule, DUE_MS), true);
  assert.equal(dateReady(parseRule({ type: "file_present", fileId: "x" }), DUE_MS - 1), true);
});

test("all rule needs every child rule", () => {
  const rule = settleRule();
  assert.equal(evaluateRule(rule, facts(DUE_MS - 1, ["file_7"])), false);
  assert.equal(evaluateRule(rule, facts(DUE_MS, [])), false);
  assert.equal(evaluateRule(rule, facts(DUE_MS, ["other"])), false);
  assert.equal(evaluateRule(rule, facts(DUE_MS, ["file_7"])), true);
});

test("parseRule normalizes dates to UTC ISO strings", () => {
  const rule = parseRule({ type: "on_date", date: "2032-01-01" });
  assert.equal(rule.date, "2032-01-01T00:00:00.000Z");
});

test("parseRule rejects bad shapes, unknown types, bad dates, and empty all", () => {
  assert.throws(() => parseRule(null), RuleError);
  assert.throws(() => parseRule({ type: "later" }), /unknown rule type: later/);
  assert.throws(() => parseRule({ type: "on_date", date: "not a date" }), /invalid date/);
  assert.throws(() => parseRule({ type: "on_date" }), /date string/);
  assert.throws(() => parseRule({ type: "file_present" }), /fileId string/);
  assert.throws(() => parseRule({ type: "all", rules: [] }), /non-empty rules array/);
  assert.throws(() => parseRule({ type: "all", rules: [{ type: "nope" }] }), RuleError);
});

test("withRuleDate moves the date and keeps file rules", () => {
  const rule = settleRule();
  const moved = withRuleDate(rule, "2033-05-06T07:08:09Z");
  assert.equal(ruleDate(moved), "2033-05-06T07:08:09.000Z");
  assert.equal(moved.rules[1].fileId, "file_7");
  assert.equal(ruleDate(rule), "2032-01-01T00:00:00.000Z");
});

test("withRuleDate rejects rules without a date and invalid dates", () => {
  const fileOnly = parseRule({ type: "file_present", fileId: "file_1" });
  assert.throws(() => withRuleDate(fileOnly, DUE_ISO), /no date to change/);
  assert.throws(() => withRuleDate(settleRule(), "soon"), /invalid date/);
});

test("ruleDate returns null when no date rule exists", () => {
  assert.equal(ruleDate(parseRule({ type: "file_present", fileId: "x" })), null);
});

test("formatUtcDate prints the UTC calendar day", () => {
  assert.equal(formatUtcDate(DUE_ISO), "January 1, 2032");
  assert.equal(formatUtcDate("2026-12-26T23:30:00-05:00"), "December 27, 2026");
  assert.throws(() => formatUtcDate("nope"), RuleError);
});
