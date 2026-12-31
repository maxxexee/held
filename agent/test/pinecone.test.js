import test from "node:test";
import assert from "node:assert/strict";
import { createGateway } from "../src/gateway.js";
import { createPineconeProvider, PineconeError } from "../src/providers/pinecone.js";
import { jsonResponse, bytesResponse } from "./support.js";

const CONNECTION = { provider: "pinecone", id: "conn_pc" };
const VERSION_HEADER = "X-Pinecone-Api-Version";

function pineconeWith(handler, sleeps = []) {
  const calls = [];
  const gateway = createGateway({
    baseUrl: "http://gw.test/v1/gateway",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return handler(url, init, calls.length);
    },
  });
  const pinecone = createPineconeProvider(gateway, CONNECTION, {
    indexName: "held",
    sleep: async (ms) => {
      sleeps.push(ms);
    },
  });
  return { pinecone, calls, sleeps };
}

test("ensureIndex creates a document index with the 2026-10 schema when missing", async () => {
  let describes = 0;
  const { pinecone, calls } = pineconeWith((url, init) => {
    if (init.method === "GET" && url.endsWith("/indexes/held")) {
      describes += 1;
      if (describes === 1) return bytesResponse("not found", 404);
      return jsonResponse({
        name: "held",
        host: "held.svc.pinecone.io",
        status: { ready: true },
      });
    }
    if (init.method === "POST" && url.endsWith("/indexes")) {
      return jsonResponse({ name: "held", status: { ready: false } }, 201);
    }
    throw new Error(`unexpected ${init.method} ${url}`);
  });
  const index = await pinecone.ensureIndex();
  assert.deepEqual(index, { name: "held", host: "held.svc.pinecone.io" });
  assert.equal(calls.length, 3);
  for (const call of calls) {
    assert.equal(call.init.headers[VERSION_HEADER], "2026-10");
  }
  const body = JSON.parse(calls[1].init.body);
  assert.deepEqual(body, {
    name: "held",
    schema: {
      fields: {
        content: {
          type: "string",
          full_text_search: { language: "en" },
          embed: {},
        },
      },
    },
  });
});

test("ensureIndex skips create when the index is already ready", async () => {
  const { pinecone, calls } = pineconeWith(() =>
    jsonResponse({ name: "held", host: "h", status: { ready: true } }),
  );
  const index = await pinecone.ensureIndex();
  assert.deepEqual(index, { name: "held", host: "h" });
  assert.equal(calls.length, 1);
});

test("ensureIndex polls until ready and throws when it never becomes ready", async () => {
  const sleeps = [];
  const ready = pineconeWith(
    (url, init, count) => {
      if (count === 1) return jsonResponse({ name: "held", status: { ready: false } });
      return jsonResponse({ name: "held", host: "h", status: { ready: true } });
    },
    sleeps,
  );
  assert.equal((await ready.pinecone.ensureIndex()).host, "h");
  assert.deepEqual(sleeps, [2000]);

  const never = pineconeWith(() => jsonResponse({ name: "held", status: { ready: false } }));
  await assert.rejects(never.pinecone.ensureIndex(), /index held is not ready/);
});

test("upsertDocuments posts documents to the namespace path with the version header", async () => {
  const { pinecone, calls } = pineconeWith(() => jsonResponse({ upserted_count: 1 }, 202));
  const result = await pinecone.upsertDocuments([
    { id: "mem_1", text: "Grandma's soup", title: "Soup", boxFileId: "file_1" },
  ]);
  assert.deepEqual(result, { upserted: 1 });
  const [call] = calls;
  assert.equal(
    call.url,
    "http://gw.test/v1/gateway/pinecone/conn_pc/indexes/held" +
      "/namespaces/memories/documents/upsert",
  );
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers[VERSION_HEADER], "2026-10");
  assert.deepEqual(JSON.parse(call.init.body), {
    documents: [
      {
        _id: "mem_1",
        content: "Grandma's soup",
        title: "Soup",
        boxFileId: "file_1",
      },
    ],
  });
});

test("search posts an embed clause and maps matches", async () => {
  const { pinecone, calls } = pineconeWith(() =>
    jsonResponse({
      matches: [
        { _id: "mem_1", _score: 0.91, content: "Grandma's soup", title: "Soup" },
        { _id: "mem_2", _score: 0.42, content: "Toast" },
      ],
    }),
  );
  const matches = await pinecone.search("soup recipe", { topK: 2 });
  assert.deepEqual(matches, [
    { id: "mem_1", score: 0.91, text: "Grandma's soup", title: "Soup" },
    { id: "mem_2", score: 0.42, text: "Toast", title: null },
  ]);
  const [call] = calls;
  assert.ok(call.url.endsWith("/indexes/held/namespaces/memories/documents/search"));
  assert.equal(call.init.headers[VERSION_HEADER], "2026-10");
  assert.deepEqual(JSON.parse(call.init.body), {
    top_k: 2,
    score_by: [{ type: "embed", fields: ["content"], query: "soup recipe" }],
    include_fields: ["content", "title"],
  });
});

test("deleteDocuments posts ids to the delete endpoint", async () => {
  const { pinecone, calls } = pineconeWith(() => jsonResponse({ deleted_count: 1 }));
  const result = await pinecone.deleteDocuments(["mem_1", "mem_2"]);
  assert.deepEqual(result, { deleted: 1 });
  const [call] = calls;
  assert.ok(
    call.url.endsWith("/indexes/held/namespaces/memories/documents/delete"),
    call.url,
  );
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers[VERSION_HEADER], "2026-10");
  assert.deepEqual(JSON.parse(call.init.body), { ids: ["mem_1", "mem_2"] });
});

test("pinecone input validation rejects bad documents, queries, and deletes", async () => {
  const { pinecone, calls } = pineconeWith(() => jsonResponse({}));
  await assert.rejects(pinecone.upsertDocuments([]), PineconeError);
  await assert.rejects(pinecone.upsertDocuments([{ id: "mem_1", text: " " }]), /needs text/);
  await assert.rejects(pinecone.search("  "), /needs query text/);
  await assert.rejects(pinecone.deleteDocuments([]), /at least one document id/);
  await assert.rejects(pinecone.deleteDocuments([" "]), /non-empty string/);
  assert.equal(calls.length, 0);
});
