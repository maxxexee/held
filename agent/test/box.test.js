import test from "node:test";
import assert from "node:assert/strict";
import { createGateway } from "../src/gateway.js";
import { createBoxProvider, BoxError } from "../src/providers/box.js";
import { jsonResponse, bytesResponse, textBytes } from "./support.js";

const CONNECTION = { provider: "box", id: "conn_box" };

function boxWith(handler) {
  const calls = [];
  const gateway = createGateway({
    baseUrl: "http://gw.test/v1/gateway",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return handler(url, init);
    },
  });
  return { box: createBoxProvider(gateway, CONNECTION), calls };
}

test("uploadFile creates the held folder once, then uploads multipart files", async () => {
  let uploads = 0;
  const { box, calls } = boxWith((url, init) => {
    if (init.method === "GET" && url.includes("/2.0/folders/0/items")) {
      return jsonResponse({ entries: [], total_count: 0 });
    }
    if (init.method === "POST" && url.endsWith("/2.0/folders")) {
      assert.deepEqual(JSON.parse(init.body), { name: "held", parent: { id: "0" } });
      return jsonResponse({ id: "f_held" });
    }
    if (init.method === "POST" && url.endsWith("/upload/files/content")) {
      uploads += 1;
      return jsonResponse({ entries: [{ id: `file_${uploads}`, name: "x" }] });
    }
    throw new Error(`unexpected box call ${init.method} ${url}`);
  });
  const first = await box.uploadFile({
    name: "letter.txt",
    bytes: textBytes("hello"),
    contentType: "text/plain",
  });
  const second = await box.uploadFile({
    name: "photo.png",
    bytes: textBytes("png"),
    contentType: "image/png",
  });
  assert.deepEqual(first, { id: "file_1", name: "letter.txt" });
  assert.deepEqual(second, { id: "file_2", name: "photo.png" });
  assert.equal(calls.length, 4);
  const rootListings = calls.filter((call) => call.url.includes("/2.0/folders/0/items"));
  assert.equal(rootListings.length, 1);

  const uploadCall = calls[2];
  assert.equal(uploadCall.init.headers["Content-Type"], undefined);
  const form = uploadCall.init.body;
  assert.ok(form instanceof FormData);
  assert.deepEqual(JSON.parse(form.get("attributes")), {
    name: "letter.txt",
    parent: { id: "f_held" },
  });
  const file = form.get("file");
  assert.equal(file.name, "letter.txt");
  assert.equal(file.type, "text/plain");
  assert.equal(await file.text(), "hello");
});

test("uploadFile reuses an existing held folder from the root listing", async () => {
  const { box, calls } = boxWith((url, init) => {
    if (init.method === "GET" && url.includes("/2.0/folders/0/items")) {
      return jsonResponse({
        entries: [{ id: "f_existing", name: "held", type: "folder" }],
        total_count: 1,
      });
    }
    if (init.method === "POST" && url.endsWith("/upload/files/content")) {
      return jsonResponse({ entries: [{ id: "file_9", name: "letter.txt" }] });
    }
    throw new Error(`unexpected box call ${init.method} ${url}`);
  });
  const saved = await box.uploadFile({ name: "letter.txt", bytes: textBytes("hi") });
  assert.equal(saved.id, "file_9");
  assert.equal(calls.length, 2);
  const form = calls[1].init.body;
  assert.deepEqual(JSON.parse(form.get("attributes")), {
    name: "letter.txt",
    parent: { id: "f_existing" },
  });
});

test("listFolder returns file entries across pages and skips folders", async () => {
  const { box, calls } = boxWith((url) => {
    if (url.includes("/2.0/folders/0/items")) {
      return jsonResponse({
        entries: [{ id: "f_held", name: "held", type: "folder" }],
        total_count: 1,
      });
    }
    if (url.includes("/2.0/folders/f_held/items") && url.endsWith("offset=0")) {
      return jsonResponse({
        entries: [
          { id: "file_1", name: "letter.txt", type: "file" },
          { id: "sub_1", name: "sub", type: "folder" },
        ],
        total_count: 3,
      });
    }
    if (url.includes("/2.0/folders/f_held/items") && url.endsWith("offset=2")) {
      return jsonResponse({
        entries: [{ id: "file_2", name: "photo.png", type: "file" }],
        total_count: 3,
      });
    }
    throw new Error(`unexpected box call ${url}`);
  });
  const files = await box.listFolder();
  assert.deepEqual(files, [
    { id: "file_1", name: "letter.txt" },
    { id: "file_2", name: "photo.png" },
  ]);
  assert.equal(calls.length, 3);
  assert.ok(calls[1].url.includes("fields=id,name,type"));
});

test("downloadFile requests file content bytes and rejects an empty id", async () => {
  const { box, calls } = boxWith((url) => {
    assert.ok(url.endsWith("/2.0/files/file_1/content"));
    return bytesResponse(new Uint8Array([1, 2, 3]));
  });
  const bytes = await box.downloadFile("file_1");
  assert.deepEqual([...bytes], [1, 2, 3]);
  assert.equal(calls.length, 1);
  await assert.rejects(box.downloadFile(""), BoxError);
  assert.equal(calls.length, 1);
});

test("uploadFile validates input and rejects a response without a file id", async () => {
  const { box, calls } = boxWith((url, init) => {
    if (init.method === "GET") return jsonResponse({ entries: [], total_count: 0 });
    if (url.endsWith("/2.0/folders")) return jsonResponse({ id: "f_held" });
    return jsonResponse({ entries: [] });
  });
  await assert.rejects(box.uploadFile({ name: " ", bytes: textBytes("x") }), /needs a file name/);
  await assert.rejects(box.uploadFile({ name: "x.txt", bytes: "text" }), /needs bytes/);
  await assert.rejects(box.uploadFile({ name: "x.txt", bytes: textBytes("x") }), /no file id/);
  assert.equal(calls.length, 3);
});
