import test from "node:test";
import assert from "node:assert/strict";
import { manualClock } from "../src/clock.js";
import { ruleDate } from "../src/rules.js";
import { memoryStore } from "./support.js";
import {
  MODE_SEND_LATER,
  MODE_SETTLE,
  createCapsule,
  sendLaterRule,
  settleRule,
  editCapsuleDate,
  cancelCapsule,
  requireCapsule,
  CapsuleError,
} from "../src/capsules.js";

const DUE_ISO = "2032-01-01T00:00:00Z";

function setup() {
  const store = memoryStore();
  const clock = manualClock("2026-12-26T12:00:00Z");
  const deps = { store, clock, newId: () => "cap_1" };
  return { store, deps };
}

function sendLaterInput(overrides = {}) {
  return {
    mode: MODE_SEND_LATER,
    to: "owner@example.com",
    subject: "Open in 2032",
    body: "Dear future",
    boxFileIds: ["file_1"],
    rule: sendLaterRule(DUE_ISO),
    ...overrides,
  };
}

test("createCapsule builds a held send-later record and saves it", () => {
  const { store, deps } = setup();
  const capsule = createCapsule(deps, sendLaterInput());
  assert.deepEqual(capsule, {
    id: "cap_1",
    mode: "send_later",
    to: "owner@example.com",
    subject: "Open in 2032",
    body: "Dear future",
    boxFileIds: ["file_1"],
    rule: { type: "on_date", date: "2032-01-01T00:00:00.000Z" },
    status: "held",
    createdAt: "2026-12-26T12:00:00.000Z",
    releasedAt: null,
  });
  assert.deepEqual(store.get("cap_1"), capsule);
});

test("createCapsule rejects unknown modes, missing fields, and bad file ids", () => {
  const { deps } = setup();
  assert.throws(() => createCapsule(deps, sendLaterInput({ mode: "remember" })), CapsuleError);
  assert.throws(() => createCapsule(deps, sendLaterInput({ to: " " })), /to address is required/);
  assert.throws(() => createCapsule(deps, sendLaterInput({ subject: "" })), /subject is required/);
  assert.throws(() => createCapsule(deps, sendLaterInput({ body: "" })), /body is required/);
  assert.throws(() => createCapsule(deps, sendLaterInput({ boxFileIds: "x" })), /must be an array/);
  assert.throws(() => createCapsule(deps, sendLaterInput({ boxFileIds: [""] })), /non-empty string/);
  assert.throws(() => createCapsule(deps, sendLaterInput({ rule: { type: "nope" } })), /unknown rule/);
});

test("settleRule requires both the date and the proof file", () => {
  const rule = settleRule(DUE_ISO, "file_9");
  assert.deepEqual(rule, {
    type: "all",
    rules: [
      { type: "on_date", date: "2032-01-01T00:00:00.000Z" },
      { type: "file_present", fileId: "file_9" },
    ],
  });
});

test("settleRule keeps the proof file name as a fallback match", () => {
  const rule = settleRule(DUE_ISO, "file_9", "proof.txt");
  assert.deepEqual(rule.rules[1], {
    type: "file_present",
    fileId: "file_9",
    fileName: "proof.txt",
  });
});

test("editCapsuleDate moves the date and keeps file rules in place", async () => {
  const { store, deps } = setup();
  const created = createCapsule(deps, {
    ...sendLaterInput(),
    mode: MODE_SETTLE,
    rule: settleRule(DUE_ISO, "file_1"),
  });
  const updated = await editCapsuleDate(deps, created.id, "2033-05-06T07:08:09Z");
  assert.equal(ruleDate(updated.rule), "2033-05-06T07:08:09.000Z");
  assert.equal(updated.rule.rules[1].fileId, "file_1");
  assert.equal(updated.createdAt, created.createdAt);
  assert.equal(store.get(created.id).rule.rules[0].date, "2033-05-06T07:08:09.000Z");
});

test("cancelCapsule marks a held capsule cancelled", async () => {
  const { store, deps } = setup();
  const created = createCapsule(deps, sendLaterInput());
  const cancelled = await cancelCapsule(deps, created.id);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(store.get(created.id).status, "cancelled");
});

test("edit and cancel reject released or cancelled capsules and unknown ids", async () => {
  const { store, deps } = setup();
  const created = createCapsule(deps, sendLaterInput());
  await cancelCapsule(deps, created.id);
  await assert.rejects(cancelCapsule(deps, created.id), /is cancelled, not held/);
  await assert.rejects(editCapsuleDate(deps, created.id, DUE_ISO), /is cancelled, not held/);
  store.put({ ...store.get(created.id), status: "released" });
  await assert.rejects(cancelCapsule(deps, created.id), /is released, not held/);
  await assert.rejects(cancelCapsule(deps, "cap_missing"), /capsule not found: cap_missing/);
  await assert.rejects(cancelCapsule(deps, ""), /capsule id is required/);
  assert.throws(() => requireCapsule(store, "cap_missing"), CapsuleError);
});

test("editCapsuleDate reports bad dates with the capsule id", async () => {
  const { deps } = setup();
  const created = createCapsule(deps, sendLaterInput());
  await assert.rejects(
    editCapsuleDate(deps, created.id, "soon"),
    /capsule cap_1 date not changed: .*invalid date: soon/,
  );
});
