/**
 * Three-beat demo with a fixed clock and in-memory Box and Resend fakes.
 * It runs the same capsules.js and release.js code as the live CLI; only the
 * clock and providers differ, so no network or config is needed.
 */

import { manualClock } from "./clock.js";
import { createCapsule, sendLaterRule, MODE_SEND_LATER } from "./capsules.js";
import { openCapsule, tick } from "./release.js";
import { formatUtcDate, ruleDate } from "./rules.js";

const DEMO_FROM = "held@demo.test";
const DEMO_TO = "owner@example.com";
const DEMO_DATE = "2032-01-01T00:00:00Z";
const DEMO_LETTER = "If you are reading this, five years have passed. Keep your promise.";
const DEMO_CAPSULE_ID = "cap_demo01";

function memoryStore() {
  const capsules = new Map();
  return {
    list: () => [...capsules.values()],
    get: (id) => capsules.get(id) ?? null,
    put: (capsule) => {
      capsules.set(capsule.id, capsule);
      return capsule;
    },
  };
}

function demoBox() {
  const files = new Map();
  let nextId = 1;
  return {
    async uploadFile({ name, bytes }) {
      const id = `file_${nextId}`;
      nextId += 1;
      files.set(id, { name, bytes });
      return { id, name };
    },
    async listFolder() {
      return [...files.entries()].map(([id, file]) => ({ id, name: file.name }));
    },
    async downloadFile(id) {
      const file = files.get(id);
      if (!file) throw new Error(`demo box has no file ${id}`);
      return file.bytes;
    },
  };
}

function demoResend() {
  const sent = [];
  return {
    sent,
    async sendEmail(message) {
      sent.push(message);
      return { id: `email_${sent.length}` };
    },
  };
}

async function sealBeat(env, io) {
  io.stdout("Beat 1 (December 26, 2026): seal it");
  const letter = {
    name: "letter.txt",
    bytes: new TextEncoder().encode(DEMO_LETTER),
    contentType: "text/plain",
  };
  const saved = await env.box.uploadFile(letter);
  const capsule = createCapsule(
    { store: env.store, clock: env.clock, newId: () => DEMO_CAPSULE_ID },
    {
      mode: MODE_SEND_LATER,
      to: DEMO_TO,
      subject: "Open in 2032",
      body: DEMO_LETTER,
      boxFileIds: [saved.id],
      rule: sendLaterRule(DEMO_DATE),
    },
  );
  const when = formatUtcDate(ruleDate(capsule.rule));
  io.stdout("  You email Held a letter, a photo, and a date: January 1, 2032.");
  io.stdout(`  Held saves the capsule in Box and replies: Locked. Opens on ${when}.`);
  io.stdout("");
  return capsule;
}

async function denyBeat(env, capsule, io) {
  io.stdout("Beat 2 (June 15, 2028): try to open it early");
  env.clock.set("2028-06-15T09:00:00Z");
  const early = await openCapsule(env.runtime, capsule.id);
  io.stdout(`  You: open ${capsule.id}`);
  io.stdout(`  Held: ${early.message}`);
  io.stdout("  The date check is plain code, not a model. The answer is the same every time.");
  io.stdout("");
}

async function wakeBeat(env, io) {
  io.stdout("Beat 3 (January 1, 2032): it wakes");
  env.clock.set("2032-01-01T00:00:00Z");
  const result = await tick(env.runtime);
  const sent = env.resend.sent[0];
  io.stdout(
    `  Held tick: ${result.released.length} released, ` +
      `${result.pending} waiting, ${result.failed.length} failed.`,
  );
  io.stdout(
    `  Email sent to ${sent.to}: "${sent.subject}" with ` +
      `${sent.attachments.length} attachment(s).`,
  );
  io.stdout(`  Capsule ${result.released[0]} is now released.`);
}

/**
 * Runs the scripted demo and writes its transcript to stdout.
 *
 * @param {{ stdout: (line: string) => void }} io
 * @returns {Promise<number>} exit code 0
 */
export async function runDemo(io) {
  const clock = manualClock("2026-12-26T12:00:00Z");
  const store = memoryStore();
  const box = demoBox();
  const resend = demoResend();
  const runtime = { store, clock, box, resend, email: { from: DEMO_FROM, to: DEMO_TO } };
  const env = { store, clock, box, resend, runtime };

  io.stdout("Held demo: one capsule, fixed clock, no network.");
  io.stdout("");
  const capsule = await sealBeat(env, io);
  await denyBeat(env, capsule, io);
  await wakeBeat(env, io);
  io.stdout("");
  io.stdout("Same rule code in production; only the clock and providers change.");
  return 0;
}
