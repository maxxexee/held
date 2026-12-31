import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { manualClock } from "../src/clock.js";
import { createStore } from "../src/store.js";
import {
  MODE_SEND_LATER,
  MODE_SETTLE,
  createCapsule,
  sendLaterRule,
  settleRule,
  cancelCapsule,
} from "../src/capsules.js";
import { openCapsule, tick } from "../src/release.js";
import { memoryStore, fakeBox, fakeResend, textBytes } from "./support.js";

const DUE_ISO = "2032-01-01T00:00:00Z";

function setup({ now = "2026-12-26T12:00:00Z", failOnSubject } = {}) {
  const clock = manualClock(now);
  const store = memoryStore();
  const box = fakeBox();
  const resend = fakeResend({ failOnSubject });
  const deps = { store, clock, box, resend, email: { from: "held@demo.test", to: "owner@example.com" } };
  let nextId = 1;
  const add = (input) =>
    createCapsule(
      { store, clock, newId: () => `cap_${nextId++}` },
      { to: "owner@example.com", subject: "Open in 2032", body: "Dear future", ...input },
    );
  return { clock, store, box, resend, deps, add };
}

async function uploadText(box, name, text = "content") {
  return box.uploadFile({ name, bytes: textBytes(text), contentType: "text/plain" });
}

test("open before the date denies with the reply text and sends nothing", async () => {
  const env = setup();
  const saved = await uploadText(env.box, "letter.txt", "Dear future");
  const capsule = env.add({
    mode: MODE_SEND_LATER,
    boxFileIds: [saved.id],
    rule: sendLaterRule(DUE_ISO),
  });
  const early = await openCapsule(env.deps, capsule.id);
  assert.equal(early.kind, "denied");
  assert.equal(
    early.message,
    "Not yet. This capsule opens on January 1, 2032. " +
      "Reply EDIT to change the date or CANCEL to delete it.",
  );
  assert.equal(env.resend.sent.length, 0);
  assert.equal(env.store.get(capsule.id).status, "held");
  env.clock.set("2031-12-31T23:59:59.999Z");
  assert.equal((await openCapsule(env.deps, capsule.id)).kind, "denied");
});

test("open on the date releases with attachments, records releasedAt, and is idempotent", async () => {
  const env = setup();
  const letter = await uploadText(env.box, "letter.txt", "Dear future");
  const photo = await uploadText(env.box, "photo.png", "png-bytes");
  const capsule = env.add({
    mode: MODE_SEND_LATER,
    subject: "Open in 2032",
    body: "Read this in five years",
    boxFileIds: [letter.id, photo.id],
    rule: sendLaterRule(DUE_ISO),
  });
  env.clock.set(DUE_ISO);
  const result = await openCapsule(env.deps, capsule.id);
  assert.equal(result.kind, "released");
  assert.equal(result.message, "Opened. Sent to owner@example.com.");
  assert.equal(env.resend.sent.length, 1);
  const [email] = env.resend.sent;
  assert.equal(email.to, "owner@example.com");
  assert.equal(email.subject, "Open in 2032");
  assert.equal(email.text, "Read this in five years");
  assert.equal(email.idempotencyKey, `held-${capsule.id}`);
  assert.deepEqual(email.attachments.map((item) => item.filename), ["letter.txt", "photo.png"]);
  assert.equal(new TextDecoder().decode(email.attachments[1].bytes), "png-bytes");

  const stored = env.store.get(capsule.id);
  assert.equal(stored.status, "released");
  assert.equal(stored.releasedAt, "2032-01-01T00:00:00.000Z");

  const again = await openCapsule(env.deps, capsule.id);
  assert.equal(again.kind, "already_released");
  assert.equal(again.message, "Already opened on January 1, 2032.");
  assert.equal(env.resend.sent.length, 1);
});

test("open reports cancelled capsules without sending", async () => {
  const env = setup();
  const capsule = env.add({ mode: MODE_SEND_LATER, rule: sendLaterRule(DUE_ISO) });
  await cancelCapsule(env.deps, capsule.id);
  env.clock.set(DUE_ISO);
  const result = await openCapsule(env.deps, capsule.id);
  assert.equal(result.kind, "cancelled");
  assert.match(result.message, /was cancelled/);
  assert.equal(env.resend.sent.length, 0);
});

test("settle releases only when the date has passed and the proof is still in Box", async () => {
  const env = setup({ now: DUE_ISO });
  const proof = await uploadText(env.box, "proof.txt");
  const capsule = env.add({
    mode: MODE_SETTLE,
    boxFileIds: [proof.id],
    rule: settleRule(DUE_ISO, proof.id),
  });
  const kept = await tick(env.deps);
  assert.deepEqual(kept, { released: [capsule.id], pending: 0, failed: [] });
  assert.equal(env.resend.sent[0].attachments[0].filename, "proof.txt");

  const missing = setup({ now: DUE_ISO });
  const proof2 = await uploadText(missing.box, "proof.txt");
  const capsule2 = missing.add({
    mode: MODE_SETTLE,
    boxFileIds: [proof2.id],
    rule: settleRule(DUE_ISO, proof2.id),
  });
  missing.box.stored.delete(proof2.id);
  const gone = await tick(missing.deps);
  assert.deepEqual(gone, { released: [], pending: 1, failed: [] });
  assert.equal(missing.resend.sent.length, 0);
  assert.equal(missing.store.get(capsule2.id).status, "held");
});

test("tick releases due capsules, keeps future ones waiting, and skips cancelled ones", async () => {
  const env = setup({ now: DUE_ISO });
  const due = env.add({ mode: MODE_SEND_LATER, subject: "Due", rule: sendLaterRule(DUE_ISO) });
  const future = env.add({
    mode: MODE_SEND_LATER,
    subject: "Future",
    rule: sendLaterRule("2033-01-01T00:00:00Z"),
  });
  const cancelled = env.add({
    mode: MODE_SEND_LATER,
    subject: "Cancelled",
    rule: sendLaterRule(DUE_ISO),
  });
  await cancelCapsule(env.deps, cancelled.id);
  const result = await tick(env.deps);
  assert.deepEqual(result, { released: [due.id], pending: 1, failed: [] });
  assert.deepEqual(env.resend.sent.map((email) => email.subject), ["Due"]);
  assert.equal(env.store.get(due.id).status, "released");
  assert.equal(env.store.get(future.id).status, "held");
  assert.equal(env.store.get(cancelled.id).status, "cancelled");
});

test("tick keeps going when one release fails, and the failed capsule stays held", async () => {
  const env = setup({ now: DUE_ISO, failOnSubject: "Bad" });
  const bad = env.add({ mode: MODE_SEND_LATER, subject: "Bad", rule: sendLaterRule(DUE_ISO) });
  const good = env.add({ mode: MODE_SEND_LATER, subject: "Good", rule: sendLaterRule(DUE_ISO) });
  const result = await tick(env.deps);
  assert.deepEqual(result.released, [good.id]);
  assert.equal(result.pending, 0);
  assert.deepEqual(result.failed, [{ id: bad.id, error: "resend rejected Bad" }]);
  assert.equal(env.store.get(bad.id).status, "held");
  assert.equal(env.store.get(good.id).status, "released");
  assert.deepEqual(env.resend.sent.map((email) => email.subject), ["Good"]);
});

test("tick with no held capsules does not touch Box", async () => {
  const env = setup();
  let listed = 0;
  env.box.listFolder = async () => {
    listed += 1;
    return [];
  };
  assert.deepEqual(await tick(env.deps), { released: [], pending: 0, failed: [] });
  assert.equal(listed, 0);
});

test("tick does not list Box when no capsule has reached its date", async () => {
  const env = setup();
  env.add({ mode: MODE_SEND_LATER, rule: sendLaterRule("2033-01-01T00:00:00Z") });
  env.add({ mode: MODE_SETTLE, rule: settleRule("2033-01-01T00:00:00Z", "file_1", "proof.txt") });
  let listed = 0;
  env.box.listFolder = async () => {
    listed += 1;
    return [];
  };
  const result = await tick(env.deps);
  assert.deepEqual(result, { released: [], pending: 2, failed: [] });
  assert.equal(listed, 0);
});

test("open denies early without listing Box", async () => {
  const env = setup();
  const capsule = env.add({ mode: MODE_SETTLE, rule: settleRule(DUE_ISO, "file_1") });
  let listed = 0;
  env.box.listFolder = async () => {
    listed += 1;
    return [];
  };
  const result = await openCapsule(env.deps, capsule.id);
  assert.equal(result.kind, "denied");
  assert.equal(listed, 0);
});

test("settle opens after the proof is re-uploaded with the same name", async () => {
  const env = setup({ now: DUE_ISO });
  const proof = await uploadText(env.box, "proof.txt", "old proof");
  const capsule = env.add({
    mode: MODE_SETTLE,
    boxFileIds: [proof.id],
    rule: settleRule(DUE_ISO, proof.id, "proof.txt"),
  });
  env.box.stored.delete(proof.id);
  const replacement = await uploadText(env.box, "proof.txt", "new proof");
  assert.notEqual(replacement.id, proof.id);
  const result = await tick(env.deps);
  assert.deepEqual(result, { released: [capsule.id], pending: 0, failed: [] });
  assert.equal(env.resend.sent.length, 1);
  assert.equal(env.resend.sent[0].attachments[0].filename, "proof.txt");
  const sentBytes = new TextDecoder().decode(env.resend.sent[0].attachments[0].bytes);
  assert.equal(sentBytes, "new proof");
});

test("tick returns null while another tick holds the release lock", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "held-release-lock-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = createStore(dir);
  const clock = manualClock(DUE_ISO);
  let finishSend;
  let markStarted;
  const sendStarted = new Promise((resolve) => {
    markStarted = resolve;
  });
  const sendGate = new Promise((resolve) => {
    finishSend = resolve;
  });
  const resend = {
    sent: [],
    async sendEmail(message) {
      markStarted();
      await sendGate;
      this.sent.push(message);
      return { id: "email_1" };
    },
  };
  const deps = { store, clock, box: fakeBox(), resend };
  const capsule = createCapsule({ store, clock }, {
    mode: MODE_SEND_LATER,
    to: "owner@example.com",
    subject: "Due",
    body: "Hi",
    rule: sendLaterRule(DUE_ISO),
  });
  const first = tick(deps);
  await sendStarted;
  assert.equal(await tick(deps), null);
  finishSend();
  const result = await first;
  assert.deepEqual(result, { released: [capsule.id], pending: 0, failed: [] });
  assert.equal(resend.sent.length, 1);
  assert.equal(store.get(capsule.id).status, "released");
});

test("open fails with the capsule id when the stored rule is invalid", async () => {
  const env = setup({ now: DUE_ISO });
  env.store.put({
    id: "cap_bad",
    mode: "send_later",
    to: "owner@example.com",
    subject: "x",
    body: "y",
    boxFileIds: [],
    rule: { type: "bogus" },
    status: "held",
    createdAt: "2026-12-26T12:00:00.000Z",
    releasedAt: null,
  });
  await assert.rejects(openCapsule(env.deps, "cap_bad"), /capsule cap_bad has an invalid rule/);
});
