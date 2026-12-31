/**
 * Capsule use cases: create, edit the date, and cancel.
 *
 * A capsule record is plain JSON stored by store.js:
 *   { id, mode, to, subject, body, boxFileIds, rule, status, createdAt, releasedAt }
 * Status moves held to released (release.js) or held to cancelled (here).
 */

import { randomBytes } from "node:crypto";
import { RELEASE_LOCK_NAME, acquireStoreLock } from "./lock.js";
import { parseRule, withRuleDate } from "./rules.js";

export const MODE_SEND_LATER = "send_later";
export const MODE_SETTLE = "settle";
export const STATUS_HELD = "held";
export const STATUS_RELEASED = "released";
export const STATUS_CANCELLED = "cancelled";

export class CapsuleError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "CapsuleError";
  }
}

const ID_BYTES = 6;
const RELEASE_WAIT_MS = 5_000;
const RELEASE_STALE_MS = 5 * 60 * 1000;

function newCapsuleId() {
  return `cap_${randomBytes(ID_BYTES).toString("hex")}`;
}

function requireText(value, name) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new CapsuleError(`${name} is required`);
  }
  return value.trim();
}

function requireFileIds(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new CapsuleError("boxFileIds must be an array");
  }
  return value.map((id) => {
    if (typeof id !== "string" || id === "") {
      throw new CapsuleError("each box file id must be a non-empty string");
    }
    return id;
  });
}

/**
 * Release rule for send-later capsules: open on one UTC date.
 *
 * @param {string} isoDate ISO 8601 timestamp
 * @returns {object} normalized rule
 */
export function sendLaterRule(isoDate) {
  return parseRule({ type: "on_date", date: isoDate });
}

/**
 * Release rule for settle capsules: open on one UTC date, but only while the
 * proof file is still in the Box folder.
 *
 * @param {string} isoDate ISO 8601 timestamp
 * @param {string} proofFileId Box file id holding the proof or stake
 * @param {string} [proofFileName] original proof file name, used as a fallback match
 * @returns {object} normalized rule
 */
export function settleRule(isoDate, proofFileId, proofFileName) {
  const fileRule = { type: "file_present", fileId: proofFileId };
  if (typeof proofFileName === "string" && proofFileName.trim() !== "") {
    fileRule.fileName = proofFileName.trim();
  }
  return parseRule({
    type: "all",
    rules: [{ type: "on_date", date: isoDate }, fileRule],
  });
}

/**
 * Builds and saves one held capsule.
 *
 * @param {{ store: object, clock: { nowIso: () => string }, newId?: () => string }} deps
 * @param {{ mode: string, to: string, subject: string, body: string, boxFileIds?: string[], rule: object }} input
 * @returns {object} saved capsule record
 */
export function createCapsule({ store, clock, newId = newCapsuleId }, input) {
  if (input.mode !== MODE_SEND_LATER && input.mode !== MODE_SETTLE) {
    throw new CapsuleError(`unknown capsule mode: ${String(input.mode)}`);
  }
  const capsule = {
    id: newId(),
    mode: input.mode,
    to: requireText(input.to, "to address"),
    subject: requireText(input.subject, "subject"),
    body: requireText(input.body, "body"),
    boxFileIds: requireFileIds(input.boxFileIds),
    rule: parseRule(input.rule),
    status: STATUS_HELD,
    createdAt: clock.nowIso(),
    releasedAt: null,
  };
  store.put(capsule);
  return capsule;
}

/**
 * Loads one capsule or throws.
 *
 * @param {object} store capsule store
 * @param {string} id capsule id
 * @returns {object} capsule record
 * @throws {CapsuleError} when the id is empty or unknown
 */
export function requireCapsule(store, id) {
  if (typeof id !== "string" || id === "") {
    throw new CapsuleError("capsule id is required");
  }
  const capsule = store.get(id);
  if (!capsule) {
    throw new CapsuleError(`capsule not found: ${id}`);
  }
  return capsule;
}

function requireHeldCapsule(store, id) {
  const capsule = requireCapsule(store, id);
  if (capsule.status !== STATUS_HELD) {
    throw new CapsuleError(`capsule ${id} is ${capsule.status}, not held`);
  }
  return capsule;
}

async function withReleaseLock(store, work) {
  const release = await acquireStoreLock(store, RELEASE_LOCK_NAME, {
    waitMs: RELEASE_WAIT_MS,
    staleMs: RELEASE_STALE_MS,
  });
  if (!release) throw new CapsuleError("another release check is still running, try again");
  try {
    return await work();
  } finally {
    release();
  }
}

/**
 * Moves a held capsule to cancelled so tick skips it. Waits for an in-flight
 * release check so a cancel cannot race the email send.
 *
 * @param {{ store: object }} deps
 * @param {string} id capsule id
 * @returns {Promise<object>} updated capsule
 */
export async function cancelCapsule({ store }, id) {
  return withReleaseLock(store, () => {
    const capsule = requireHeldCapsule(store, id);
    const updated = { ...capsule, status: STATUS_CANCELLED };
    store.put(updated);
    return updated;
  });
}

/**
 * Moves the release date of a held capsule to a new UTC timestamp.
 *
 * @param {{ store: object }} deps
 * @param {string} id capsule id
 * @param {string} isoDate new ISO 8601 timestamp
 * @returns {Promise<object>} updated capsule
 * @throws {CapsuleError} when the capsule is not held or the date is invalid
 */
export async function editCapsuleDate({ store }, id, isoDate) {
  return withReleaseLock(store, () => {
    const capsule = requireHeldCapsule(store, id);
    let rule;
    try {
      rule = withRuleDate(capsule.rule, isoDate);
    } catch (error) {
      throw new CapsuleError(`capsule ${id} date not changed: ${error.message}`, {
        cause: error,
      });
    }
    const updated = { ...capsule, rule };
    store.put(updated);
    return updated;
  });
}
