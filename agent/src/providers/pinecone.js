/**
 * Pinecone provider over the Sprites connector gateway.
 *
 * Uses the 2026-10 Documents API with integrated embedding. The gateway
 * resolves the index host for `/indexes/<name>/...` paths, so document calls
 * go through the same gateway base as control calls:
 *   POST /indexes
 *   GET  /indexes/<name>
 *   POST /indexes/<name>/namespaces/<ns>/documents/upsert
 *   POST /indexes/<name>/namespaces/<ns>/documents/search
 *   POST /indexes/<name>/namespaces/<ns>/documents/delete
 * Every request sends the version header; the gateway adds the API key.
 */

import { GatewayError } from "../gateway.js";

export class PineconeError extends Error {
  constructor(message, options) {
    super(message, options);
    this.name = "PineconeError";
  }
}

const API_VERSION = "2026-10";
const TEXT_FIELD = "content";
const NAMESPACE = "memories";
const UPSERT_BATCH_SIZE = 96;
const INDEX_POLL_MS = 2000;
const INDEX_MAX_POLLS = 30;
const DEFAULT_TOP_K = 3;
const MAX_DELETE_IDS = 1000;

async function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toDocument(doc) {
  if (typeof doc?.id !== "string" || doc.id === "") {
    throw new PineconeError("document needs an id");
  }
  if (typeof doc.text !== "string" || doc.text.trim() === "") {
    throw new PineconeError(`document ${doc.id} needs text`);
  }
  const document = { _id: doc.id, [TEXT_FIELD]: doc.text };
  if (doc.title) document.title = doc.title;
  if (doc.boxFileId) document.boxFileId = doc.boxFileId;
  return document;
}

function toMatch(match) {
  return {
    id: String(match._id ?? ""),
    score: typeof match._score === "number" ? match._score : null,
    text: typeof match[TEXT_FIELD] === "string" ? match[TEXT_FIELD] : "",
    title: typeof match.title === "string" ? match.title : null,
  };
}

/**
 * Creates a Pinecone provider bound to one gateway connection.
 *
 * @param {object} gateway client from createGateway
 * @param {{ provider: string, id: string }} connection gateway connection
 * @param {{ indexName: string, sleep?: (ms: number) => Promise<void> }} options index name and test sleep
 * @returns {{ ensureIndex: Function, upsertDocuments: Function, search: Function, deleteDocuments: Function }} provider
 */
export function createPineconeProvider(
  gateway,
  connection,
  { indexName, sleep = defaultSleep },
) {
  if (typeof indexName !== "string" || indexName === "") {
    throw new PineconeError("pinecone index name is required");
  }
  const headers = { "X-Pinecone-Api-Version": API_VERSION };
  const indexPath = `/indexes/${encodeURIComponent(indexName)}`;
  const namespacePath = `${indexPath}/namespaces/${NAMESPACE}/documents`;

  async function describeIndex() {
    try {
      return await gateway.requestJson(connection, indexPath, { headers });
    } catch (error) {
      if (error instanceof GatewayError && error.status === 404) return null;
      throw error;
    }
  }

  async function createIndex() {
    const schema = {
      fields: {
        [TEXT_FIELD]: { type: "string", full_text_search: { language: "en" }, embed: {} },
      },
    };
    return gateway.requestJson(connection, "/indexes", {
      method: "POST",
      headers,
      json: { name: indexName, schema },
    });
  }

  async function ensureIndex() {
    let index = await describeIndex();
    if (!index) index = await createIndex();
    for (let poll = 0; !index?.status?.ready && poll < INDEX_MAX_POLLS; poll += 1) {
      await sleep(INDEX_POLL_MS);
      index = await describeIndex();
    }
    if (!index?.status?.ready) {
      throw new PineconeError(`pinecone index ${indexName} is not ready`);
    }
    return { name: index.name ?? indexName, host: index.host ?? null };
  }

  async function upsertDocuments(documents) {
    if (!Array.isArray(documents) || documents.length === 0) {
      throw new PineconeError("upsert needs at least one document");
    }
    let upserted = 0;
    for (let start = 0; start < documents.length; start += UPSERT_BATCH_SIZE) {
      const batch = documents
        .slice(start, start + UPSERT_BATCH_SIZE)
        .map(toDocument);
      const result = await gateway.requestJson(connection, `${namespacePath}/upsert`, {
        method: "POST",
        headers,
        json: { documents: batch },
      });
      upserted += Number.isInteger(result?.upserted_count)
        ? result.upserted_count
        : batch.length;
    }
    return { upserted };
  }

  async function search(queryText, { topK = DEFAULT_TOP_K } = {}) {
    if (typeof queryText !== "string" || queryText.trim() === "") {
      throw new PineconeError("search needs query text");
    }
    const result = await gateway.requestJson(connection, `${namespacePath}/search`, {
      method: "POST",
      headers,
      json: {
        top_k: topK,
        score_by: [{ type: "embed", fields: [TEXT_FIELD], query: queryText }],
        include_fields: [TEXT_FIELD, "title"],
      },
    });
    const matches = Array.isArray(result?.matches) ? result.matches : [];
    return matches.map(toMatch);
  }

  async function deleteDocuments(ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new PineconeError("delete needs at least one document id");
    }
    if (ids.length > MAX_DELETE_IDS) {
      throw new PineconeError(`delete accepts at most ${MAX_DELETE_IDS} ids`);
    }
    const clean = ids.map((id) => {
      if (typeof id !== "string" || id.trim() === "") {
        throw new PineconeError("each document id must be a non-empty string");
      }
      return id.trim();
    });
    const result = await gateway.requestJson(connection, `${namespacePath}/delete`, {
      method: "POST",
      headers,
      json: { ids: clean },
    });
    const deleted = Number.isInteger(result?.deleted_count)
      ? result.deleted_count
      : Number.isInteger(result?.matched_records)
        ? result.matched_records
        : clean.length;
    return { deleted };
  }

  return { ensureIndex, upsertDocuments, search, deleteDocuments };
}
