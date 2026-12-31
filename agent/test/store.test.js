import test from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStore, StoreError } from "../src/store.js";

function tempDir(t) {
  const dir = mkdtempSync(join(tmpdir(), "held-store-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function capsule(id, extra = {}) {
  return {
    id,
    mode: "send_later",
    to: "owner@example.com",
    subject: `Subject ${id}`,
    body: "Letter text",
    boxFileIds: [],
    rule: { type: "on_date", date: "2032-01-01T00:00:00.000Z" },
    status: "held",
    createdAt: "2026-12-26T12:00:00.000Z",
    releasedAt: null,
    ...extra,
  };
}

test("a missing store file lists as empty", (t) => {
  const store = createStore(join(tempDir(t), "data"));
  assert.deepEqual(store.list(), []);
  assert.equal(store.get("cap_missing"), null);
});

test("put stores, lists, gets, and replaces capsules by id", (t) => {
  const store = createStore(join(tempDir(t), "data"));
  store.put(capsule("cap_1"));
  store.put(capsule("cap_2"));
  assert.deepEqual(store.list().map((item) => item.id), ["cap_1", "cap_2"]);
  assert.equal(store.get("cap_2").subject, "Subject cap_2");
  store.put(capsule("cap_1", { status: "released" }));
  assert.equal(store.list().length, 2);
  assert.equal(store.get("cap_1").status, "released");
});

test("store file is private (0600) and valid JSON with a version", (t) => {
  const store = createStore(join(tempDir(t), "data"));
  store.put(capsule("cap_1"));
  assert.equal(statSync(store.filePath).mode & 0o777, 0o600);
  const data = JSON.parse(readFileSync(store.filePath, "utf8"));
  assert.equal(data.version, 1);
  assert.equal(data.capsules.length, 1);
});

test("a corrupt store file throws StoreError with the path", (t) => {
  const store = createStore(join(tempDir(t), "data"));
  store.put(capsule("cap_1"));
  writeFileSync(store.filePath, "{not json");
  assert.throws(() => store.list(), (error) => {
    assert.ok(error instanceof StoreError);
    assert.match(error.message, /not valid json/);
    assert.ok(error.message.includes(store.filePath));
    return true;
  });
});

test("a store file with an unexpected shape throws StoreError", (t) => {
  const store = createStore(join(tempDir(t), "data"));
  store.put(capsule("cap_1"));
  writeFileSync(store.filePath, JSON.stringify({ version: 1, capsules: "nope" }));
  assert.throws(() => store.list(), /unexpected shape/);
});

test("createStore rejects an empty data directory", () => {
  assert.throws(() => createStore(""), StoreError);
});

test("put removes its lock file and clears a dead owner lock", (t) => {
  const dir = tempDir(t);
  const store = createStore(dir);
  store.put(capsule("cap_1"));
  assert.equal(existsSync(`${store.filePath}.lock`), false);
  writeFileSync(`${store.filePath}.lock`, "999999\n");
  store.put(capsule("cap_2"));
  assert.equal(existsSync(`${store.filePath}.lock`), false);
  assert.deepEqual(store.list().map((item) => item.id), ["cap_1", "cap_2"]);
});

test("put reports busy when another live holder keeps the lock", (t) => {
  const dir = tempDir(t);
  const store = createStore(dir, { lockWaitMs: 30 });
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${store.filePath}.lock`, `${process.pid}\n`);
  assert.throws(() => store.put(capsule("cap_1")), /capsule store .* is busy/);
  rmSync(`${store.filePath}.lock`);
  store.put(capsule("cap_1"));
  assert.equal(store.list().length, 1);
});
