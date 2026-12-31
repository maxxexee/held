/**
 * Judge demo actions: create, open, cancel, and ask. These use the real rule
 * checks and the real Resend provider for optional judge email delivery, but
 * operate only on an isolated session object.
 */

import { randomBytes } from "node:crypto";
import {
  MODE_SEND_LATER,
  STATUS_CANCELLED,
  STATUS_HELD,
  STATUS_RELEASED,
  sendLaterRule,
} from "../capsules.js";
import { dateReady, parseRule } from "../rules.js";
import { denyMessage } from "../release.js";
import { formatAnswer } from "../memory.js";
import { DemoError, addHistory, publicCapsule } from "./demo-sessions.js";
import { DEMO_INBOX } from "./demo-seed.js";

export const WHEN_NOW = "now";
export const WHEN_MINUTE = "minute";
export const MAX_CAPSULES_PER_SESSION = 5;

const MINUTE_MS = 60 * 1000;
const STOP_WORDS = new Set([
  "what", "when", "where", "which", "who", "why", "how", "did", "does", "do",
  "the", "and", "for", "with", "that", "this", "from", "about", "into", "was",
  "were", "are", "is", "in", "on", "to", "of", "my", "me", "i", "a", "an",
]);

function hasFileRule(rule) {
  if (rule.type === "file_present") return true;
  if (rule.type === "all") return rule.rules.some(hasFileRule);
  return false;
}

function findCapsule(session, id) {
  const capsule = session.capsules.find((item) => item.id === id);
  if (!capsule) throw new DemoError(`capsule not found: ${id}`, { status: 404 });
  return capsule;
}

function reply(kind, capsule, message) {
  return { kind, capsule: publicCapsule(capsule), message };
}

async function sendDemoEmail({ resend, clock }, session, capsule) {
  try {
    await resend.sendEmail({
      to: capsule.to,
      subject: capsule.subject,
      text: capsule.body,
      attachments: [],
      idempotencyKey: `held-demo-${session.id}-${capsule.id}`,
    });
  } catch (error) {
    addHistory(session, {
      at: new Date(clock.nowMs()).toISOString(),
      kind: "failed",
      subject: capsule.subject,
      detail: "The email service did not answer. The capsule stayed held.",
    });
    throw new DemoError("The email service did not answer. The capsule stayed held.", {
      status: 502,
      cause: error,
    });
  }
}

async function releaseHeldCapsule(deps, session, capsule) {
  if (capsule.deliver) await sendDemoEmail(deps, session, capsule);
  const updated = {
    ...capsule,
    status: STATUS_RELEASED,
    releasedAt: new Date(deps.clock.nowMs()).toISOString(),
  };
  session.capsules = session.capsules.map((item) => (item.id === capsule.id ? updated : item));
  addHistory(session, {
    at: updated.releasedAt,
    kind: STATUS_RELEASED,
    subject: updated.subject,
    detail: capsule.deliver ? "Delivered by email." : "Opened in the demo inbox. No email sent.",
  });
  const message = capsule.deliver
    ? "Opened. Check your inbox."
    : "Opened in your demo inbox. No email was sent.";
  return reply("released", updated, message);
}

/**
 * Tries to open one demo capsule now.
 *
 * @param {{ clock: object, resend: object }} deps demo providers and clock
 * @param {object} session demo session
 * @param {string} id capsule id
 * @returns {Promise<{ kind: string, capsule: object, message: string }>} result
 */
export async function openDemoCapsule(deps, session, id) {
  const capsule = findCapsule(session, id);
  if (capsule.status === STATUS_CANCELLED) {
    return reply("cancelled", capsule, `Capsule ${id} was cancelled.`);
  }
  if (capsule.status === STATUS_RELEASED) {
    return reply("already_released", capsule, "Already opened.");
  }
  const rule = parseRule(capsule.rule);
  if (!dateReady(rule, deps.clock.nowMs())) {
    return reply("denied", capsule, denyMessage(rule));
  }
  if (hasFileRule(rule)) {
    return reply("denied", capsule, "Not yet. This capsule needs its proof file in Box.");
  }
  if (session.releasing.has(capsule.id)) {
    throw new DemoError("A release check is already running for this capsule.", { status: 409 });
  }
  session.releasing.add(capsule.id);
  try {
    return await releaseHeldCapsule(deps, session, capsule);
  } finally {
    session.releasing.delete(capsule.id);
  }
}

/**
 * Releases due judge-created capsules. Failures stay held.
 *
 * @param {{ clock: object, resend: object }} deps demo providers and clock
 * @param {object} session demo session
 * @returns {Promise<{ released: number, failed: number }>} counts for this check
 */
export async function releaseDue(deps, session) {
  const nowMs = deps.clock.nowMs();
  let released = 0;
  let failed = 0;
  for (const capsule of [...session.capsules]) {
    if (capsule.status !== STATUS_HELD || capsule.origin !== "user") continue;
    let rule;
    try {
      rule = parseRule(capsule.rule);
    } catch {
      failed += 1;
      continue;
    }
    if (!dateReady(rule, nowMs)) continue;
    try {
      const result = await openDemoCapsule(deps, session, capsule.id);
      if (result.kind === "released") released += 1;
    } catch {
      failed += 1;
    }
  }
  return { released, failed };
}

/**
 * Creates one judge demo capsule, opening it now when requested.
 *
 * @param {{ clock: object, resend: object }} deps demo providers and clock
 * @param {object} session demo session
 * @param {{ subject: string, body: string, email: string, when: string }} input clean input
 * @returns {Promise<{ kind: string, capsule: object, message: string }>} result
 */
export async function createDemoCapsule(deps, session, { subject, body, email, when }) {
  if (session.created >= MAX_CAPSULES_PER_SESSION) {
    throw new DemoError("This demo session already made five capsules. Reload to start a fresh sandbox.", {
      status: 429,
    });
  }
  const nowMs = deps.clock.nowMs();
  const now = new Date(nowMs).toISOString();
  const opensAt = when === WHEN_MINUTE ? new Date(nowMs + MINUTE_MS).toISOString() : now;
  const capsule = {
    id: `demo_${randomBytes(5).toString("hex")}`,
    origin: "user",
    mode: MODE_SEND_LATER,
    to: email || DEMO_INBOX,
    deliver: Boolean(email),
    subject,
    body,
    boxFileIds: [],
    rule: sendLaterRule(opensAt),
    status: STATUS_HELD,
    createdAt: now,
    releasedAt: null,
  };
  session.capsules.push(capsule);
  session.created += 1;
  if (when === WHEN_NOW) return openDemoCapsule(deps, session, capsule.id);
  return reply("held", capsule, "Sealed. It opens in about a minute. Keep this page open.");
}

/**
 * Cancels one judge-created capsule before its date.
 *
 * @param {{ clock: object }} deps demo clock
 * @param {object} session demo session
 * @param {string} id capsule id
 * @returns {{ kind: string, capsule: object, message: string }} result
 */
export function cancelDemoCapsule(deps, session, id) {
  const capsule = findCapsule(session, id);
  if (capsule.origin !== "user") {
    throw new DemoError("Cancel is only for capsules you create in the demo.", { status: 400 });
  }
  if (capsule.status !== STATUS_HELD) {
    throw new DemoError(`capsule ${id} is ${capsule.status}, not held`, { status: 409 });
  }
  const updated = { ...capsule, status: STATUS_CANCELLED };
  session.capsules = session.capsules.map((item) => (item.id === id ? updated : item));
  addHistory(session, {
    at: new Date(deps.clock.nowMs()).toISOString(),
    kind: STATUS_CANCELLED,
    subject: updated.subject,
    detail: "Cancelled before the date. It was not sent.",
  });
  return reply("cancelled", updated, `Cancelled ${id}. It will not be sent.`);
}

function tokens(text) {
  return String(text)
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length > 2 && !STOP_WORDS.has(word));
}

function searchMemories(memories, question) {
  const words = tokens(question);
  if (words.length === 0) return [];
  const scored = memories
    .map((memory) => {
      const haystack = `${memory.title} ${memory.text}`.toLowerCase();
      const score = words.reduce((sum, word) => sum + (haystack.includes(word) ? 1 : 0), 0);
      return { memory, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score)
    .slice(0, 2);
  return scored.map(({ memory }, index) => ({
    id: memory.id,
    title: memory.title,
    text: memory.text,
    score: Number((0.92 - index * 0.14).toFixed(3)),
  }));
}

/**
 * Answers a question from the seeded demo memories.
 *
 * @param {object} session demo session
 * @param {string} question judge question
 * @returns {{ answer: string, matches: object[] }} local demo answer
 */
export function askDemo(session, question) {
  const matches = searchMemories(session.memories, question);
  return { answer: formatAnswer(matches), matches };
}
