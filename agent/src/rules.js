/**
 * Release rules: pure, deterministic predicates over time and Box facts.
 *
 * Rules are plain data and are validated once by `parseRule` before they reach
 * `evaluateRule`. No model runs here, so the same facts always give the same
 * answer. `nowMs` is UTC milliseconds since epoch.
 */

export class RuleError extends Error {
  constructor(message) {
    super(message);
    this.name = "RuleError";
  }
}

const UTC_DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  month: "long",
  day: "numeric",
  year: "numeric",
});

function parseDate(value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new RuleError("on_date rule needs a date string");
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new RuleError(`on_date rule has an invalid date: ${value}`);
  }
  return new Date(ms).toISOString();
}

function parseOnDate(rule) {
  return { type: "on_date", date: parseDate(rule.date) };
}

function parseFilePresent(rule) {
  if (typeof rule.fileId !== "string" || rule.fileId === "") {
    throw new RuleError("file_present rule needs a fileId string");
  }
  const parsed = { type: "file_present", fileId: rule.fileId };
  if (rule.fileName !== undefined) {
    if (typeof rule.fileName !== "string" || rule.fileName.trim() === "") {
      throw new RuleError("file_present fileName must be a non-empty string");
    }
    parsed.fileName = rule.fileName.trim();
  }
  return parsed;
}

function parseAll(rule) {
  if (!Array.isArray(rule.rules) || rule.rules.length === 0) {
    throw new RuleError("all rule needs a non-empty rules array");
  }
  return { type: "all", rules: rule.rules.map(parseRule) };
}

/**
 * Validates a rule object and returns a normalized copy.
 *
 * @param {unknown} input raw rule, for example from the capsule store
 * @returns {object} normalized rule with ISO dates in UTC
 * @throws {RuleError} when the shape, type, or date is invalid
 */
export function parseRule(input) {
  if (input === null || typeof input !== "object") {
    throw new RuleError("rule must be an object");
  }
  switch (input.type) {
    case "on_date":
      return parseOnDate(input);
    case "file_present":
      return parseFilePresent(input);
    case "all":
      return parseAll(input);
    default:
      throw new RuleError(`unknown rule type: ${String(input.type)}`);
  }
}

/**
 * Evaluates a parsed rule against clock and Box facts.
 *
 * @param {object} rule rule returned by `parseRule`
 * @param {{ nowMs: number, presentFileIds: ReadonlySet<string>, presentFileNames?: ReadonlySet<string> }} facts
 * @returns {boolean} true when the capsule may be released
 */
export function evaluateRule(rule, facts) {
  switch (rule.type) {
    case "on_date":
      return facts.nowMs >= Date.parse(rule.date);
    case "file_present":
      if (facts.presentFileIds.has(rule.fileId)) return true;
      return Boolean(rule.fileName && facts.presentFileNames?.has(rule.fileName));
    case "all":
      return rule.rules.every((child) => evaluateRule(child, facts));
    default:
      throw new RuleError(`unknown rule type: ${String(rule.type)}`);
  }
}

/**
 * Checks only the date parts of a rule tree. File rules have no date, so they
 * pass. `tick` and `open` use this to skip the Box folder listing until a
 * capsule can open.
 *
 * @param {object} rule rule returned by `parseRule`
 * @param {number} nowMs UTC milliseconds since epoch
 * @returns {boolean} true when every date in the rule has arrived
 */
export function dateReady(rule, nowMs) {
  switch (rule.type) {
    case "on_date":
      return nowMs >= Date.parse(rule.date);
    case "file_present":
      return true;
    case "all":
      return rule.rules.every((child) => dateReady(child, nowMs));
    default:
      throw new RuleError(`unknown rule type: ${String(rule.type)}`);
  }
}

/**
 * Finds the first release date inside a rule tree.
 *
 * @param {object} rule parsed rule
 * @returns {string | null} ISO date or null when the rule has no date rule
 */
export function ruleDate(rule) {
  if (rule.type === "on_date") return rule.date;
  if (rule.type === "all") {
    for (const child of rule.rules) {
      const date = ruleDate(child);
      if (date) return date;
    }
  }
  return null;
}

function replaceDate(rule, date) {
  if (rule.type === "on_date") return { type: "on_date", date };
  if (rule.type === "all") {
    return { type: "all", rules: rule.rules.map((child) => replaceDate(child, date)) };
  }
  return rule;
}

/**
 * Returns a copy of a rule with every date rule moved to the new date.
 *
 * @param {object} rule raw or parsed rule
 * @param {string} isoDate new ISO 8601 timestamp
 * @returns {object} normalized rule with the new date
 * @throws {RuleError} when the rule has no date or the date is invalid
 */
export function withRuleDate(rule, isoDate) {
  const parsed = parseRule(rule);
  if (ruleDate(parsed) === null) {
    throw new RuleError("rule has no date to change");
  }
  return replaceDate(parsed, parseDate(isoDate));
}

/**
 * Formats an ISO date as a UTC calendar day, for example "January 1, 2032".
 *
 * @param {string} isoDate ISO 8601 timestamp
 * @returns {string} human readable UTC date
 * @throws {RuleError} when the date does not parse
 */
export function formatUtcDate(isoDate) {
  const ms = Date.parse(isoDate);
  if (Number.isNaN(ms)) {
    throw new RuleError(`invalid date: ${isoDate}`);
  }
  return UTC_DATE_FORMAT.format(new Date(ms));
}
