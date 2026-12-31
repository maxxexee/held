/**
 * In-memory sandbox sessions and email quota for the public judge demo.
 * No owner data and no disk state live here.
 */

import { randomBytes } from "node:crypto";
import { capsuleSummary } from "./overview.js";
import { DEMO_INBOX, MAX_HISTORY, seedCapsules, seedHistory, seedMemories } from "./demo-seed.js";

const SESSION_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_SESSIONS = 600;
const MAX_EMAILS_PER_HOUR = 3;
const EMAIL_WINDOW_MS = 60 * 60 * 1000;

export class DemoError extends Error {
  constructor(message, { status = 400, cause } = {}) {
    super(message, { cause });
    this.name = "DemoError";
    this.status = status;
  }
}

/**
 * Adds one release event to the session history, keeping the newest entries.
 *
 * @param {object} session demo session
 * @param {object} event history fields without an id
 */
export function addHistory(session, event) {
  session.history.unshift({ id: `hist_${randomBytes(4).toString("hex")}`, ...event });
  if (session.history.length > MAX_HISTORY) session.history.length = MAX_HISTORY;
}

/**
 * Builds a client capsule summary without ever returning a judge email.
 *
 * @param {object} capsule internal demo capsule record
 * @returns {object} capsule summary safe to send as JSON
 */
export function publicCapsule(capsule) {
  const summary = capsuleSummary(capsule);
  summary.to =
    capsule.origin === "user" ? (capsule.deliver ? "your email" : DEMO_INBOX) : capsule.to;
  summary.own = capsule.origin === "user";
  return summary;
}

function newSession(now) {
  return {
    id: `demo_${randomBytes(12).toString("hex")}`,
    createdAt: now,
    lastSeen: now,
    created: 0,
    releasing: new Set(),
    capsules: seedCapsules(),
    memories: seedMemories(),
    history: seedHistory(),
  };
}

function pruneSessions(sessions, { maxSessions, ttlMs, now }) {
  for (const [id, session] of sessions) {
    if (session.lastSeen + ttlMs <= now) sessions.delete(id);
  }
  while (sessions.size >= maxSessions) {
    const oldest = [...sessions.values()].sort((a, b) => a.lastSeen - b.lastSeen)[0];
    if (!oldest) break;
    sessions.delete(oldest.id);
  }
}

function recentAttempts(attempts, ip, { now, emailWindowMs }) {
  const list = (attempts.get(ip) ?? []).filter((at) => at > now - emailWindowMs);
  if (list.length === 0) attempts.delete(ip);
  else attempts.set(ip, list);
  return list;
}

/**
 * Creates the session resolver and per-IP email limiter.
 *
 * @param {{ clock: { nowMs: Function }, maxSessions?: number, ttlMs?: number,
 *   maxEmailsPerIp?: number, emailWindowMs?: number }} options
 * @returns {{ resolveSession: Function, canSendEmail: Function, recordEmailAttempt: Function }}
 */
export function createDemoSessions({
  clock,
  maxSessions = MAX_SESSIONS,
  ttlMs = SESSION_TTL_MS,
  maxEmailsPerIp = MAX_EMAILS_PER_HOUR,
  emailWindowMs = EMAIL_WINDOW_MS,
}) {
  const sessions = new Map();
  const attempts = new Map();

  function resolveSession(id) {
    const now = clock.nowMs();
    pruneSessions(sessions, { maxSessions, ttlMs, now });
    if (typeof id === "string" && sessions.has(id)) {
      const session = sessions.get(id);
      session.lastSeen = now;
      return { id, session, created: false };
    }
    const session = newSession(now);
    sessions.set(session.id, session);
    return { id: session.id, session, created: true };
  }

  function canSendEmail(ip) {
    const now = clock.nowMs();
    return recentAttempts(attempts, ip, { now, emailWindowMs }).length < maxEmailsPerIp;
  }

  function recordEmailAttempt(ip) {
    const now = clock.nowMs();
    const list = recentAttempts(attempts, ip, { now, emailWindowMs });
    list.push(now);
    attempts.set(ip, list);
  }

  return { resolveSession, canSendEmail, recordEmailAttempt };
}
