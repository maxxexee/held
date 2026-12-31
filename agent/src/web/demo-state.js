/**
 * Read model for one judge demo session. Strips judge emails through
 * publicCapsule and returns counts, next opening, history, and memories.
 */

import { STATUS_HELD } from "../capsules.js";
import { MAX_CAPSULES_PER_SESSION } from "./demo-actions.js";
import { publicCapsule } from "./demo-sessions.js";

function tally(capsules) {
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
  return { counts, nextOpening };
}

/**
 * Builds the public state payload for a judge demo session.
 *
 * @param {{ clock: { nowMs: Function }, session: object, tick: { released: number, failed: number } }} options
 * @returns {object} demo state safe to send as JSON
 */
export function buildDemoState({ clock, session, tick }) {
  const iso = new Date(clock.nowMs()).toISOString();
  const capsules = session.capsules
    .map(publicCapsule)
    .sort((left, right) => String(right.createdAt).localeCompare(String(left.createdAt)));
  const { counts, nextOpening } = tally(capsules);
  const pending = session.capsules.filter((capsule) => capsule.status === STATUS_HELD).length;
  return {
    now: iso,
    sample: true,
    capsules,
    counts,
    nextOpening,
    memories: session.memories,
    history: session.history,
    lastTick: `Tick ${iso}: ${tick.released} released, ${pending} waiting, ${tick.failed} failed.`,
    created: session.created,
    maxCapsules: MAX_CAPSULES_PER_SESSION,
  };
}
