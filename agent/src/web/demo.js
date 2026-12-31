/**
 * Public judge demo: composes in-memory sessions with demo actions and state.
 * Sessions never read or write the owner store.
 */

import { createDemoSessions } from "./demo-sessions.js";
import {
  askDemo,
  cancelDemoCapsule,
  createDemoCapsule,
  openDemoCapsule,
  releaseDue,
} from "./demo-actions.js";
import { buildDemoState } from "./demo-state.js";

export { DemoError } from "./demo-sessions.js";
export { WHEN_MINUTE, WHEN_NOW } from "./demo-actions.js";

/**
 * Creates the in-memory judge demo service.
 *
 * @param {{ resend: object, clock: { nowMs: Function }, maxSessions?: number,
 *   ttlMs?: number, maxEmailsPerIp?: number, emailWindowMs?: number }} options
 * @returns {object} demo service with session, state, create, open, cancel,
 *   ask, and email quota methods
 */
export function createDemoService({
  resend,
  clock,
  maxSessions,
  ttlMs,
  maxEmailsPerIp,
  emailWindowMs,
}) {
  const sessions = createDemoSessions({ clock, maxSessions, ttlMs, maxEmailsPerIp, emailWindowMs });
  const deps = { clock, resend };

  return {
    ...sessions,
    createCapsule: (session, input) => createDemoCapsule(deps, session, input),
    openCapsule: (session, id) => openDemoCapsule(deps, session, id),
    cancelCapsule: (session, id) => cancelDemoCapsule(deps, session, id),
    ask: (session, question) => askDemo(session, question),
    state: async (session) =>
      buildDemoState({ clock, session, tick: await releaseDue(deps, session) }),
  };
}
