import test from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createGateway } from "../src/gateway.js";
import { createResendProvider, ResendError } from "../src/providers/resend.js";
import { jsonResponse, textBytes } from "./support.js";

const CONNECTION = { provider: "resend", id: "conn_resend" };

function resendWith(handler, from = "held@demo.test") {
  const calls = [];
  const gateway = createGateway({
    baseUrl: "http://gw.test/v1/gateway",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return handler(url, init);
    },
  });
  return { resend: createResendProvider(gateway, CONNECTION, { from }), calls };
}

test("sendEmail posts from, to, text, and base64 attachments to /emails", async () => {
  const { resend, calls } = resendWith(() => jsonResponse({ id: "email_9" }));
  const result = await resend.sendEmail({
    to: "owner@example.com",
    subject: "Open in 2032",
    text: "Hello",
    attachments: [{ filename: "letter.txt", bytes: textBytes("Hi") }],
    idempotencyKey: "held-cap_1",
  });
  assert.deepEqual(result, { id: "email_9" });
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.equal(call.url, "http://gw.test/v1/gateway/resend/conn_resend/emails");
  assert.equal(call.init.method, "POST");
  assert.equal(call.init.headers["Idempotency-Key"], "held-cap_1");
  assert.equal(call.init.headers["Content-Type"], "application/json");
  assert.equal("Authorization" in call.init.headers, false);
  assert.deepEqual(JSON.parse(call.init.body), {
    from: "held@demo.test",
    to: ["owner@example.com"],
    subject: "Open in 2032",
    text: "Hello",
    attachments: [{ filename: "letter.txt", content: Buffer.from("Hi").toString("base64") }],
  });
});

test("sendEmail omits attachments and the idempotency header when not given", async () => {
  const { resend, calls } = resendWith(() => jsonResponse({ id: "email_1" }));
  await resend.sendEmail({ to: "owner@example.com", subject: "Plain", text: "Body" });
  const body = JSON.parse(calls[0].init.body);
  assert.equal("attachments" in body, false);
  assert.equal("Idempotency-Key" in calls[0].init.headers, false);
});

test("sendEmail rejects a response without an email id", async () => {
  const { resend } = resendWith(() => jsonResponse({}));
  await assert.rejects(
    resend.sendEmail({ to: "owner@example.com", subject: "x", text: "y" }),
    ResendError,
  );
});

test("the provider needs a from address", () => {
  assert.throws(() => resendWith(() => jsonResponse({}), ""), /needs a from address/);
});
