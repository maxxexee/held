/**
 * Release path: `open` tries one capsule now, `tick` checks every held
 * capsule. Both evaluate rules with plain code over the clock and the Box
 * folder listing, then send email through Resend. A capsule is marked
 * released only after Resend accepts the message.
 *
 * A cross-process release lock makes the web timer, cron, open, and cancel
 * take turns. The Box folder is listed only when at least one capsule has
 * reached its date, so idle checks do not call Box.
 */

import { RELEASE_LOCK_NAME, acquireStoreLock } from "./lock.js";
import { parseRule, evaluateRule, dateReady, ruleDate, formatUtcDate } from "./rules.js";
import {
  STATUS_HELD,
  STATUS_RELEASED,
  STATUS_CANCELLED,
  CapsuleError,
  requireCapsule,
} from "./capsules.js";

const OPEN_WAIT_MS = 5_000;
const RELEASE_STALE_MS = 5 * 60 * 1000;

/**
 * Denial reply for a capsule whose rule is not met yet.
 *
 * @param {object} rule parsed rule
 * @returns {string} reply text
 */
export function denyMessage(rule) {
  const date = ruleDate(rule);
  if (!date) return "Not yet. The release rule is not met.";
  const when = formatUtcDate(date);
  return `Not yet. This capsule opens on ${when}. Reply EDIT to change the date or CANCEL to delete it.`;
}

function parseCapsuleRule(capsule) {
  try {
    return parseRule(capsule.rule);
  } catch (error) {
    throw new CapsuleError(`capsule ${capsule.id} has an invalid rule: ${error.message}`, {
      cause: error,
    });
  }
}

function fileMaps(files) {
  const filesByName = new Map();
  for (const file of files) {
    if (!filesByName.has(file.name)) filesByName.set(file.name, file.id);
  }
  return {
    presentFileIds: new Set(files.map((file) => file.id)),
    presentFileNames: new Set(files.map((file) => file.name)),
    filesById: new Map(files.map((file) => [file.id, file.name])),
    filesByName,
  };
}

function fallbackFileName(rule, fileId) {
  if (rule.type === "file_present" && rule.fileId === fileId) return rule.fileName ?? null;
  if (rule.type === "all") {
    for (const child of rule.rules) {
      const name = fallbackFileName(child, fileId);
      if (name) return name;
    }
  }
  return null;
}

function resolveAttachment(rule, facts, fileId) {
  const knownName = facts.filesById.get(fileId);
  if (knownName) return { fileId, name: knownName };
  const fallbackName = fallbackFileName(rule, fileId);
  const fallbackId = fallbackName ? facts.filesByName.get(fallbackName) : null;
  if (fallbackId) return { fileId: fallbackId, name: fallbackName };
  return { fileId, name: fileId };
}

async function releaseCapsule(capsule, deps, rule, facts) {
  const attachments = [];
  for (const id of capsule.boxFileIds) {
    const resolved = resolveAttachment(rule, facts, id);
    const bytes = await deps.box.downloadFile(resolved.fileId);
    attachments.push({ filename: resolved.name, bytes });
  }
  await deps.resend.sendEmail({
    to: capsule.to,
    subject: capsule.subject,
    text: capsule.body,
    attachments,
    idempotencyKey: `held-${capsule.id}`,
  });
  const updated = { ...capsule, status: STATUS_RELEASED, releasedAt: deps.clock.nowIso() };
  deps.store.put(updated);
  return updated;
}

async function acquireReleaseLock(store, waitMs) {
  return acquireStoreLock(store, RELEASE_LOCK_NAME, {
    waitMs,
    staleMs: RELEASE_STALE_MS,
  });
}

async function openLocked(deps, id) {
  const capsule = requireCapsule(deps.store, id);
  if (capsule.status === STATUS_CANCELLED) {
    return { kind: "cancelled", capsule, message: `Capsule ${id} was cancelled.` };
  }
  if (capsule.status === STATUS_RELEASED) {
    const when = formatUtcDate(capsule.releasedAt);
    return { kind: "already_released", capsule, message: `Already opened on ${when}.` };
  }
  const rule = parseCapsuleRule(capsule);
  const nowMs = deps.clock.nowMs();
  if (!dateReady(rule, nowMs)) {
    return { kind: "denied", capsule, message: denyMessage(rule) };
  }
  const files = await deps.box.listFolder();
  const facts = { nowMs, ...fileMaps(files) };
  if (!evaluateRule(rule, facts)) {
    return { kind: "denied", capsule, message: denyMessage(rule) };
  }
  const released = await releaseCapsule(capsule, deps, rule, facts);
  return { kind: "released", capsule: released, message: `Opened. Sent to ${released.to}.` };
}

/**
 * Tries to open one capsule now. `kind` is released, already_released, denied,
 * or cancelled depending on the capsule state and rule result. Waits briefly
 * for another release check to finish.
 *
 * @param {{ store: object, clock: object, box: object, resend: object }} deps
 * @param {string} id capsule id
 * @returns {Promise<{ kind: string, capsule: object, message: string }>} result with reply text
 * @throws {CapsuleError} when another release check holds the lock past the wait
 */
export async function openCapsule(deps, id) {
  const release = await acquireReleaseLock(deps.store, OPEN_WAIT_MS);
  if (!release) throw new CapsuleError("another release check is still running, try again");
  try {
    return await openLocked(deps, id);
  } finally {
    release();
  }
}

async function runTick(deps) {
  const held = deps.store.list().filter((capsule) => capsule.status === STATUS_HELD);
  const result = { released: [], pending: 0, failed: [] };
  if (held.length === 0) return result;
  const nowMs = deps.clock.nowMs();
  const candidates = [];
  for (const capsule of held) {
    let rule;
    try {
      rule = parseCapsuleRule(capsule);
    } catch (error) {
      result.failed.push({ id: capsule.id, error: error.message });
      continue;
    }
    if (!dateReady(rule, nowMs)) {
      result.pending += 1;
      continue;
    }
    candidates.push({ capsule, rule });
  }
  if (candidates.length === 0) return result;
  const files = await deps.box.listFolder();
  const facts = { nowMs, ...fileMaps(files) };
  for (const { capsule, rule } of candidates) {
    try {
      if (!evaluateRule(rule, facts)) {
        result.pending += 1;
        continue;
      }
      const updated = await releaseCapsule(capsule, deps, rule, facts);
      result.released.push(updated.id);
    } catch (error) {
      result.failed.push({ id: capsule.id, error: error.message });
    }
  }
  return result;
}

/**
 * Checks every held capsule once and releases the ones whose rule is met.
 * One failed release does not stop the others; failed capsules stay held and
 * report their error. Returns null when another release check is running.
 *
 * @param {{ store: object, clock: object, box: object, resend: object }} deps
 * @returns {Promise<{ released: string[], pending: number, failed: { id: string, error: string }[] } | null>}
 */
export async function tick(deps) {
  const release = await acquireReleaseLock(deps.store, 0);
  if (!release) return null;
  try {
    return await runTick(deps);
  } finally {
    release();
  }
}
