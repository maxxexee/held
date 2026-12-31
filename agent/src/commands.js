/**
 * Command handlers: each handler checks its options, calls the domain use
 * cases, and prints plain text through the io object.
 */

import { writeFileSync } from "node:fs";
import { CliError } from "./args.js";
import { readUploadFile } from "./files.js";
import { parseRule, ruleDate, formatUtcDate } from "./rules.js";
import {
  MODE_SEND_LATER,
  MODE_SETTLE,
  createCapsule,
  sendLaterRule,
  settleRule,
  editCapsuleDate,
  cancelCapsule,
} from "./capsules.js";
import { openCapsule, tick } from "./release.js";
import { remember, ask, forget } from "./memory.js";
import { STORE_VERSION } from "./store.js";

const DEFAULT_TOP_K = 3;
const MAX_TOP_K = 10;
const UNTITLED_MEMORY = "Untitled memory";

const OPTION_SETS = {
  "send-later": ["date", "subject", "body", "to", "file"],
  settle: ["date", "subject", "body", "to", "file"],
  remember: ["title", "body", "file", "audio"],
  ask: ["question", "topK", "voice"],
  edit: ["date"],
  export: ["out"],
};

function kebab(name) {
  return name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function assertOptions(command, options) {
  const allowed = OPTION_SETS[command] ?? [];
  for (const name of Object.keys(options)) {
    if (!allowed.includes(name)) {
      throw new CliError(`${command} does not take --${kebab(name)}`);
    }
  }
}

function requireOption(options, name) {
  const value = options[name];
  if (typeof value !== "string" || value.trim() === "") {
    throw new CliError(`--${kebab(name)} is required`);
  }
  return value;
}

async function readBody(value, io) {
  if (value !== "-") return value;
  const text = await io.readStdin();
  if (text.trim() === "") throw new CliError("stdin body is empty");
  return text;
}

function optionFiles(options) {
  const paths = Array.isArray(options.file) ? options.file : [];
  return paths.map(readUploadFile);
}

async function uploadFiles(box, uploads) {
  const ids = [];
  for (const upload of uploads) {
    const saved = await box.uploadFile(upload);
    ids.push(saved.id);
  }
  return ids;
}

function parseTopK(value) {
  if (value === undefined) return DEFAULT_TOP_K;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_TOP_K) {
    throw new CliError(`--top-k must be a whole number from 1 to ${MAX_TOP_K}`);
  }
  return parsed;
}

function formatScore(score) {
  return score === null ? "n/a" : score.toFixed(3);
}

function capsuleDate(capsule) {
  try {
    return ruleDate(parseRule(capsule.rule));
  } catch {
    return null;
  }
}

async function sendLater(runtime, options, io) {
  assertOptions("send-later", options);
  const rule = sendLaterRule(requireOption(options, "date"));
  const body = await readBody(requireOption(options, "body"), io);
  const boxFileIds = await uploadFiles(runtime.box, optionFiles(options));
  const capsule = createCapsule(runtime, {
    mode: MODE_SEND_LATER,
    to: options.to ?? runtime.email.to,
    subject: requireOption(options, "subject"),
    body,
    boxFileIds,
    rule,
  });
  const when = formatUtcDate(ruleDate(capsule.rule));
  io.stdout(`Locked ${capsule.id}. Opens on ${when}.`);
  return 0;
}

async function settle(runtime, options, io) {
  assertOptions("settle", options);
  const ruleDateValue = requireOption(options, "date");
  const body = await readBody(requireOption(options, "body"), io);
  const uploads = optionFiles(options);
  if (uploads.length !== 1) {
    throw new CliError("settle needs exactly one --file proof");
  }
  const saved = await runtime.box.uploadFile(uploads[0]);
  const capsule = createCapsule(runtime, {
    mode: MODE_SETTLE,
    to: options.to ?? runtime.email.to,
    subject: requireOption(options, "subject"),
    body,
    boxFileIds: [saved.id],
    rule: settleRule(ruleDateValue, saved.id, uploads[0].name),
  });
  const when = formatUtcDate(ruleDate(capsule.rule));
  io.stdout(`Locked ${capsule.id}. Opens on ${when} if the proof stays in Box.`);
  return 0;
}

async function rememberHandler(runtime, options, io) {
  assertOptions("remember", options);
  const title = typeof options.title === "string" ? options.title : UNTITLED_MEMORY;
  const text = options.body === undefined ? "" : await readBody(options.body, io);
  const files = optionFiles(options);
  const audio = options.audio === undefined ? null : readUploadFile(options.audio);
  const result = await remember(runtime, { title, text, files, audio });
  io.stdout(`Remembered ${result.id}: ${result.title}.`);
  if (result.fileCount > 0) io.stdout(`Saved ${result.fileCount} file(s) to Box.`);
  if (result.indexed) {
    io.stdout("Indexed in Pinecone. New memories take a few seconds to search.");
  }
  return 0;
}

function saveVoice(filePath, audio, io) {
  try {
    writeFileSync(filePath, audio);
  } catch (error) {
    throw new CliError(`cannot write voice reply ${filePath}: ${error.message}`, {
      cause: error,
    });
  }
  io.stdout(`Voice reply saved to ${filePath}.`);
}

async function askHandler(runtime, options, positionals, io) {
  assertOptions("ask", options);
  const question = (options.question ?? positionals.join(" ")).trim();
  if (question === "") {
    throw new CliError('ask needs a question: held ask "When is the party?"');
  }
  const result = await ask(runtime, {
    question,
    topK: parseTopK(options.topK),
    voice: options.voice !== undefined,
  });
  io.stdout(result.answer);
  if (result.matches.length > 1) {
    io.stdout("");
    result.matches.forEach((match, index) => {
      io.stdout(`${index + 1}. ${match.title ?? match.id} (score ${formatScore(match.score)})`);
    });
  }
  if (result.audio) saveVoice(options.voice, result.audio, io);
  return 0;
}

async function openHandler(runtime, positionals, io) {
  const id = positionals[0];
  if (!id) throw new CliError("open needs a capsule id");
  const result = await openCapsule(runtime, id);
  io.stdout(result.message);
  return result.kind === "cancelled" ? 1 : 0;
}

async function editHandler(runtime, options, positionals, io) {
  assertOptions("edit", options);
  const id = positionals[0];
  if (!id) throw new CliError("edit needs a capsule id");
  const updated = await editCapsuleDate(runtime, id, requireOption(options, "date"));
  const when = formatUtcDate(ruleDate(updated.rule));
  io.stdout(`Updated ${updated.id}. Now opens on ${when}.`);
  return 0;
}

async function cancelHandler(runtime, positionals, io) {
  const id = positionals[0];
  if (!id) throw new CliError("cancel needs a capsule id");
  const updated = await cancelCapsule(runtime, id);
  io.stdout(`Cancelled ${updated.id}. It will not be sent.`);
  return 0;
}

async function forgetHandler(runtime, positionals, io) {
  const id = positionals[0];
  if (!id) throw new CliError("forget needs a memory id");
  const result = await forget(runtime, id);
  io.stdout(`Forgot ${result.id}. Search will not return it. The Box file stays.`);
  return 0;
}

function exportHandler(runtime, options, io) {
  assertOptions("export", options);
  const data = { version: STORE_VERSION, capsules: runtime.store.list() };
  const text = JSON.stringify(data, null, 2);
  if (options.out !== undefined) {
    const out = requireOption(options, "out");
    writeFileSync(out, `${text}\n`, { mode: 0o600 });
    io.stdout(`Exported ${data.capsules.length} capsule(s) to ${out}.`);
    return 0;
  }
  io.stdout(text);
  return 0;
}

async function tickHandler(runtime, io) {
  const result = await tick(runtime);
  if (!result) {
    io.stdout("Tick skipped: another release check is running.");
    return 0;
  }
  io.stdout(
    `Tick ${runtime.clock.nowIso()}: ${result.released.length} released, ` +
      `${result.pending} waiting, ${result.failed.length} failed.`,
  );
  for (const id of result.released) io.stdout(`  released ${id}`);
  for (const failure of result.failed) {
    io.stderr(`  failed ${failure.id}: ${failure.error}`);
  }
  return result.failed.length > 0 ? 1 : 0;
}

function listHandler(runtime, io) {
  const capsules = runtime.store.list();
  if (capsules.length === 0) {
    io.stdout("No capsules yet.");
    return 0;
  }
  for (const capsule of capsules) {
    const date = capsuleDate(capsule);
    const when = date ? ` opens ${formatUtcDate(date)}` : "";
    io.stdout(
      `${capsule.id}  ${capsule.status}  ${capsule.mode}${when}  ` +
        `${capsule.subject} -> ${capsule.to}`,
    );
  }
  return 0;
}

export const COMMANDS = {
  "send-later": (ctx) => sendLater(ctx.runtime, ctx.options, ctx.io),
  settle: (ctx) => settle(ctx.runtime, ctx.options, ctx.io),
  remember: (ctx) => rememberHandler(ctx.runtime, ctx.options, ctx.io),
  ask: (ctx) => askHandler(ctx.runtime, ctx.options, ctx.positionals, ctx.io),
  open: (ctx) => openHandler(ctx.runtime, ctx.positionals, ctx.io),
  edit: (ctx) => editHandler(ctx.runtime, ctx.options, ctx.positionals, ctx.io),
  cancel: (ctx) => cancelHandler(ctx.runtime, ctx.positionals, ctx.io),
  forget: (ctx) => forgetHandler(ctx.runtime, ctx.positionals, ctx.io),
  export: (ctx) => exportHandler(ctx.runtime, ctx.options, ctx.io),
  tick: (ctx) => tickHandler(ctx.runtime, ctx.io),
  list: (ctx) => listHandler(ctx.runtime, ctx.io),
};
