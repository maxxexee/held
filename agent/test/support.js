/**
 * Shared test fakes for the Held agent: in-memory store, Box, Resend, and
 * HTTP response helpers. No network and no disk state outside temp dirs.
 */

import { manualClock } from "../src/clock.js";

export function memoryStore(initial = []) {
  const capsules = new Map(initial.map((capsule) => [capsule.id, capsule]));
  return {
    list: () => [...capsules.values()],
    get: (id) => capsules.get(id) ?? null,
    put: (capsule) => {
      capsules.set(capsule.id, capsule);
      return capsule;
    },
  };
}

export function fakeBox({ files = [] } = {}) {
  const stored = new Map(files.map((file) => [file.id, file]));
  const calls = { uploads: [], downloads: [] };
  let nextId = files.length + 1;
  return {
    stored,
    calls,
    async uploadFile({ name, bytes, contentType }) {
      const id = `file_${nextId}`;
      nextId += 1;
      stored.set(id, { id, name, bytes, contentType });
      calls.uploads.push({ id, name });
      return { id, name };
    },
    async listFolder() {
      return [...stored.values()].map(({ id, name }) => ({ id, name }));
    },
    async downloadFile(id) {
      calls.downloads.push(id);
      const file = stored.get(id);
      if (!file) throw new Error(`box file not found: ${id}`);
      return file.bytes;
    },
  };
}

export function fakeResend({ failOnSubject } = {}) {
  const sent = [];
  return {
    sent,
    async sendEmail(message) {
      if (failOnSubject && message.subject === failOnSubject) {
        throw new Error(`resend rejected ${message.subject}`);
      }
      sent.push(message);
      return { id: `email_${sent.length}` };
    },
  };
}

export function fakePinecone({ matches = [] } = {}) {
  const calls = [];
  return {
    calls,
    async ensureIndex() {
      calls.push({ kind: "ensure" });
      return { name: "held", host: null };
    },
    async upsertDocuments(documents) {
      calls.push({ kind: "upsert", documents });
      return { upserted: documents.length };
    },
    async search(queryText, { topK }) {
      calls.push({ kind: "search", queryText, topK });
      return matches;
    },
    async deleteDocuments(ids) {
      calls.push({ kind: "delete", ids });
      return { deleted: ids.length };
    },
  };
}

export function fakeDeepgram() {
  const calls = [];
  return {
    calls,
    async transcribe(bytes, contentType) {
      calls.push({ kind: "transcribe", bytes, contentType });
      return "spoken words";
    },
    async speak(text) {
      calls.push({ kind: "speak", text });
      return textBytes("voice-audio");
    },
  };
}

export function fakeRuntime(overrides = {}) {
  return {
    store: memoryStore(),
    clock: manualClock("2026-12-26T12:00:00Z"),
    box: fakeBox(),
    resend: fakeResend(),
    pinecone: fakePinecone(),
    deepgram: fakeDeepgram(),
    email: { from: "held@demo.test", to: "owner@example.com" },
    ...overrides,
  };
}

export function textBytes(text) {
  return new TextEncoder().encode(text);
}

export function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

export function bytesResponse(body, status = 200, headers = {}) {
  return new Response(body, { status, headers });
}
