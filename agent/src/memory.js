/**
 * Remember mode: file items in Box, index their text in Pinecone, answer
 * questions from Pinecone, and use Deepgram for voice notes and replies.
 * `forget` removes a memory from the Pinecone search index. The Box connector
 * is read and write only, so a file uploaded with the memory stays in Box.
 */

import { randomBytes } from "node:crypto";

export class MemoryError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "MemoryError";
  }
}

const ID_BYTES = 6;
const DEFAULT_TOP_K = 3;
const MAX_TOP_K = 10;

function newMemoryId() {
  return `mem_${randomBytes(ID_BYTES).toString("hex")}`;
}

/**
 * Stores one memory: uploads files and audio to Box, then indexes the text
 * (plus the Deepgram transcript when audio is given) in Pinecone.
 *
 * @param {{ box: object, pinecone: object, deepgram?: object | null }} deps live or fake providers
 * @param {object} input memory input
 * @param {string} input.title memory title
 * @param {string} [input.text] text to index
 * @param {{ name: string, bytes: Uint8Array, contentType: string }[]} [input.files] files for Box
 * @param {{ name: string, bytes: Uint8Array, contentType: string } | null} [input.audio] voice note
 * @param {() => string} [input.newId] id generator for tests
 * @returns {Promise<object>} stored memory summary with id, title, text, boxFileIds,
 *   indexed, and fileCount
 */
export async function remember(deps, input) {
  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (title === "") throw new MemoryError("remember needs a title");
  const files = Array.isArray(input.files) ? input.files : [];
  let text = typeof input.text === "string" ? input.text.trim() : "";
  if (input.audio) {
    if (!deps.deepgram) {
      throw new MemoryError("audio needs the deepgram connector (HELD_DEEPGRAM_CONN)");
    }
    const transcript = await deps.deepgram.transcribe(input.audio.bytes, input.audio.contentType);
    text = text === "" ? transcript : `${text}\n\n${transcript}`;
  }
  if (text === "" && files.length === 0) {
    throw new MemoryError("remember needs text, a file, or audio");
  }
  const uploads = input.audio ? [...files, input.audio] : files;
  const boxFileIds = [];
  for (const file of uploads) {
    const uploaded = await deps.box.uploadFile(file);
    boxFileIds.push(uploaded.id);
  }
  const id = (input.newId ?? newMemoryId)();
  let indexed = false;
  if (text !== "") {
    await deps.pinecone.ensureIndex();
    await deps.pinecone.upsertDocuments([
      { id, text, title, boxFileId: boxFileIds[0] ?? null },
    ]);
    indexed = true;
  }
  return { id, title, text, boxFileIds, indexed, fileCount: uploads.length };
}

export function formatAnswer(matches) {
  if (matches.length === 0) return "I could not find anything about that yet.";
  const top = matches[0];
  const title = top.title ? `${top.title}: ` : "";
  return `${title}${top.text}`.trim();
}

/**
 * Answers a question from indexed memories, optionally as Deepgram speech.
 *
 * @param {{ pinecone: object, deepgram?: object | null }} deps live or fake providers
 * @param {{ question: string, topK?: number, voice?: boolean }} input question and reply options
 * @returns {Promise<{ question: string, matches: object[], answer: string, audio: Uint8Array | null }>}
 *   answer text, ranked matches, and optional speech bytes
 */
export async function ask(deps, { question, topK = DEFAULT_TOP_K, voice = false }) {
  const query = typeof question === "string" ? question.trim() : "";
  if (query === "") throw new MemoryError("ask needs a question");
  if (!Number.isInteger(topK) || topK < 1 || topK > MAX_TOP_K) {
    throw new MemoryError(`top-k must be a whole number from 1 to ${MAX_TOP_K}`);
  }
  const matches = await deps.pinecone.search(query, { topK });
  const answer = formatAnswer(matches);
  let audio = null;
  if (voice) {
    if (!deps.deepgram) {
      throw new MemoryError("voice reply needs the deepgram connector (HELD_DEEPGRAM_CONN)");
    }
    audio = await deps.deepgram.speak(answer);
  }
  return { question: query, matches, answer, audio };
}

/**
 * Removes one memory from the search index.
 *
 * @param {{ pinecone: object }} deps live or fake providers
 * @param {string} id memory id
 * @returns {Promise<{ id: string, deleted: number }>} forgotten id and count
 * @throws {MemoryError} when the id is empty
 */
export async function forget(deps, id) {
  const target = typeof id === "string" ? id.trim() : "";
  if (target === "") throw new MemoryError("forget needs a memory id");
  const result = await deps.pinecone.deleteDocuments([target]);
  return { id: target, deleted: result.deleted };
}
