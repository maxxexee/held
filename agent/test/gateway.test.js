import test from "node:test";
import assert from "node:assert/strict";
import { createGateway, GatewayError } from "../src/gateway.js";
import { jsonResponse, bytesResponse } from "./support.js";

const CONNECTION = { provider: "resend", id: "conn_1" };

function gatewayWith(handler) {
  const calls = [];
  const gateway = createGateway({
    baseUrl: "http://gw.test/v1/gateway/",
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return handler(url, init);
    },
  });
  return { gateway, calls };
}

test("requestJson sends JSON and headers with no Authorization header", async () => {
  const { gateway, calls } = gatewayWith(() => jsonResponse({ id: "email_1" }));
  const result = await gateway.requestJson(CONNECTION, "/emails", {
    method: "POST",
    json: { to: ["owner@example.com"] },
    headers: { "Idempotency-Key": "held-cap_1" },
  });
  assert.deepEqual(result, { id: "email_1" });
  assert.equal(calls[0].url, "http://gw.test/v1/gateway/resend/conn_1/emails");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  assert.equal(calls[0].init.headers["Idempotency-Key"], "held-cap_1");
  assert.equal("Authorization" in calls[0].init.headers, false);
  assert.deepEqual(JSON.parse(calls[0].init.body), { to: ["owner@example.com"] });
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test("raw body sets the given content type, and FormData keeps boundary unset", async () => {
  const { gateway, calls } = gatewayWith(() => jsonResponse({ ok: true }));
  const raw = new Uint8Array([1, 2, 3]);
  await gateway.requestJson(CONNECTION, "/v1/listen", {
    method: "POST",
    body: raw,
    contentType: "audio/wav",
  });
  assert.equal(calls[0].init.headers["Content-Type"], "audio/wav");
  assert.equal(calls[0].init.body, raw);

  const form = new FormData();
  form.set("file", new Blob([raw]), "note.wav");
  await gateway.requestJson(CONNECTION, "/2.0/files/content", { method: "POST", body: form });
  assert.equal("Content-Type" in calls[1].init.headers, false);
  assert.equal(calls[1].init.body, form);
});

test("requestJson returns null for an empty success body", async () => {
  const { gateway } = gatewayWith(() => bytesResponse("", 202));
  assert.equal(await gateway.requestJson(CONNECTION, "/empty", { method: "POST" }), null);
});

test("requestBytes returns response bytes", async () => {
  const { gateway } = gatewayWith(() => bytesResponse(new Uint8Array([9, 8, 7])));
  const bytes = await gateway.requestBytes(CONNECTION, "/2.0/files/f1/content");
  assert.deepEqual([...bytes], [9, 8, 7]);
});

test("a non-ok response throws GatewayError with provider, path, status, and detail", async () => {
  const detail = "x".repeat(500);
  const { gateway } = gatewayWith(() => bytesResponse(detail, 403));
  await assert.rejects(
    gateway.requestJson(CONNECTION, "/emails", { method: "POST", json: {} }),
    (error) => {
      assert.ok(error instanceof GatewayError);
      assert.equal(error.provider, "resend");
      assert.equal(error.path, "/emails");
      assert.equal(error.status, 403);
      assert.ok(error.message.includes("resend/emails returned 403"));
      assert.ok(error.message.length < 400);
      return true;
    },
  );
});

test("invalid JSON throws GatewayError", async () => {
  const { gateway } = gatewayWith(() => bytesResponse("<html>"));
  await assert.rejects(gateway.requestJson(CONNECTION, "/x"), /returned invalid json/);
});

test("network failure wraps the cause in GatewayError", async () => {
  const gateway = createGateway({
    baseUrl: "http://gw.test",
    fetchImpl: async () => {
      throw new TypeError("connect ECONNREFUSED");
    },
  });
  await assert.rejects(gateway.requestJson(CONNECTION, "/x"), (error) => {
    assert.ok(error instanceof GatewayError);
    assert.match(error.message, /gateway request failed for resend\/x/);
    assert.match(error.cause.message, /ECONNREFUSED/);
    return true;
  });
});

test("urlFor needs a provider and id, and the factory needs a base URL", () => {
  const gateway = createGateway({ baseUrl: "http://gw.test", fetchImpl: async () => {} });
  assert.throws(() => gateway.urlFor({ provider: "box" }, "/x"), /connection needs provider and id/);
  assert.throws(() => createGateway({ baseUrl: "", fetchImpl: async () => {} }), /base url is required/);
  assert.throws(() => createGateway({ baseUrl: "http://gw.test", fetchImpl: null }), /fetch implementation/);
});
