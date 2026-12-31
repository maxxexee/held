/**
 * Dashboard read model: turns capsule records into summaries the page can
 * render, plus counts, the next opening, and the last tick log line.
 */

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { formatUtcDate, parseRule, ruleDate } from "../rules.js";
import { MODE_SETTLE, STATUS_HELD } from "../capsules.js";
import { readTickStatus, tickSummary } from "../tick-log.js";

const LAST_TICK_MAX_LENGTH = 240;

/**
 * Builds the client shape for one capsule. Bad rules stay visible as having no
 * date instead of breaking the overview.
 *
 * @param {object} capsule stored capsule record
 * @returns {object} capsule summary safe to send as JSON
 */
export function capsuleSummary(capsule) {
  let opensAt = null;
  let opensOn = null;
  try {
    opensAt = ruleDate(parseRule(capsule.rule));
    if (opensAt) opensOn = formatUtcDate(opensAt);
  } catch {
    opensAt = null;
  }
  return {
    id: capsule.id,
    mode: capsule.mode,
    status: capsule.status,
    subject: capsule.subject,
    to: capsule.to,
    body: capsule.body,
    opensAt,
    opensOn,
    createdAt: capsule.createdAt,
    releasedAt: capsule.releasedAt,
    fileCount: Array.isArray(capsule.boxFileIds) ? capsule.boxFileIds.length : 0,
    needsProof: capsule.mode === MODE_SETTLE,
  };
}

async function readLastTick(dataDir) {
  try {
    const text = await readFile(join(dataDir, "tick.log"), "utf8");
    const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
    if (lines.length === 0) return null;
    return lines[lines.length - 1].slice(0, LAST_TICK_MAX_LENGTH);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Builds the overview payload for an authenticated owner.
 *
 * @param {{ runtime: object, dataDir: string }} ctx runtime and data directory
 * @returns {Promise<object>} overview payload
 */
export async function buildOverview(ctx) {
  const capsules = ctx.runtime.store
    .list()
    .map(capsuleSummary)
    .sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
  const counts = { held: 0, released: 0, cancelled: 0 };
  let nextOpening = null;
  for (const capsule of capsules) {
    if (Object.hasOwn(counts, capsule.status)) counts[capsule.status] += 1;
    if (capsule.status !== STATUS_HELD || !capsule.opensAt) continue;
    if (!nextOpening || Date.parse(capsule.opensAt) < Date.parse(nextOpening.opensAt)) {
      nextOpening = {
        id: capsule.id,
        subject: capsule.subject,
        opensAt: capsule.opensAt,
        opensOn: capsule.opensOn,
      };
    }
  }
  const status = await readTickStatus(ctx.dataDir);
  const subjectById = new Map(capsules.map((capsule) => [capsule.id, capsule.subject]));
  const failures = status
    ? status.failed.map((failure) => ({
        id: failure.id,
        subject: subjectById.get(failure.id) ?? null,
        error: String(failure.error ?? ""),
      }))
    : [];
  return {
    now: ctx.runtime.clock.nowIso(),
    owner: ctx.runtime.email.to,
    capsules,
    counts,
    nextOpening,
    lastTick: status ? tickSummary(status, status.iso) : await readLastTick(ctx.dataDir),
    failures,
  };
}
