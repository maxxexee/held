/**
 * Wall clock seam.
 *
 * Domain rules take a `nowMs` value in UTC milliseconds. The CLI injects the
 * real clock; the scripted demo injects a fixed clock so the same rule code
 * runs without waiting for 2032.
 */

export class ClockError extends Error {
  constructor(message) {
    super(message);
    this.name = "ClockError";
  }
}

function parseIso(isoDate) {
  const nowMs = Date.parse(isoDate);
  if (Number.isNaN(nowMs)) {
    throw new ClockError(`invalid clock date: ${isoDate}`);
  }
  return nowMs;
}

function clockAt(readMs) {
  return {
    nowMs: () => readMs(),
    nowIso: () => new Date(readMs()).toISOString(),
  };
}

/**
 * Real UTC clock. The source function exists so tests can inject time.
 *
 * @param {() => number} [sourceMs] milliseconds since epoch
 */
export function realClock(sourceMs = () => Date.now()) {
  if (typeof sourceMs !== "function") {
    throw new ClockError("clock source must be a function");
  }
  return clockAt(sourceMs);
}

/**
 * Fixed UTC clock for the demo and tests. Rejects dates that do not parse.
 *
 * @param {string} isoDate ISO 8601 timestamp
 */
export function fixedClock(isoDate) {
  const nowMs = parseIso(isoDate);
  return clockAt(() => nowMs);
}

/**
 * Manual UTC clock for the demo and tests. `set` moves it to a new ISO date.
 *
 * @param {string} isoDate start timestamp
 */
export function manualClock(isoDate) {
  let nowMs = parseIso(isoDate);
  return {
    ...clockAt(() => nowMs),
    set: (nextIso) => {
      nowMs = parseIso(nextIso);
    },
  };
}
