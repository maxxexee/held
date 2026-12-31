import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig, ConfigError } from "../src/config.js";

const BASE_ENV = {
  HELD_BOX_CONN: "box_1",
  HELD_RESEND_CONN: "resend_1",
  HELD_PINECONE_CONN: "pinecone_1",
  HELD_FROM_EMAIL: "held@demo.test",
  HELD_TO_EMAIL: "owner@example.com",
};

test("loadConfig parses required fields and fills defaults", () => {
  const config = loadConfig(BASE_ENV);
  assert.equal(config.gatewayBase, "http://sprite.internal/v1/gateway");
  assert.deepEqual(config.connections.box, { provider: "box", id: "box_1" });
  assert.equal(config.connections.deepgram, null);
  assert.deepEqual(config.email, { from: "held@demo.test", to: "owner@example.com" });
  assert.equal(config.pineconeIndex, "held");
  assert.equal(config.dataDir, "data");
  assert.deepEqual(config.deepgramModels, {
    listenModel: "nova-3",
    voiceModel: "aura-2-thalia-en",
  });
});

test("loadConfig accepts a display-name sender and optional settings", () => {
  const config = loadConfig({
    ...BASE_ENV,
    HELD_FROM_EMAIL: "Held <held@blackrail.xyz>",
    HELD_DEEPGRAM_CONN: "dg_1",
    HELD_PINECONE_INDEX: "recipes",
    HELD_DATA_DIR: "/home/sprite/held-data",
    HELD_GATEWAY_BASE: "http://gw.test/v1/gateway/",
    HELD_DEEPGRAM_LISTEN_MODEL: "nova-2",
    HELD_DEEPGRAM_VOICE_MODEL: "aura-1",
  });
  assert.equal(config.email.from, "Held <held@blackrail.xyz>");
  assert.equal(config.connections.deepgram.id, "dg_1");
  assert.equal(config.pineconeIndex, "recipes");
  assert.equal(config.dataDir, "/home/sprite/held-data");
  assert.equal(config.gatewayBase, "http://gw.test/v1/gateway/");
  assert.deepEqual(config.deepgramModels, { listenModel: "nova-2", voiceModel: "aura-1" });
});

test("loadConfig parses dashboard settings and rejects a bad port", () => {
  const defaults = loadConfig(BASE_ENV);
  assert.deepEqual(defaults.dashboard, {
    password: "",
    sessionSecret: "",
    siteDir: "site",
    port: 8080,
  });
  const config = loadConfig({
    ...BASE_ENV,
    HELD_DASHBOARD_PASSWORD: "correct horse battery",
    HELD_SESSION_SECRET: "x".repeat(32),
    HELD_SITE_DIR: "/home/sprite/site",
    HELD_PORT: "9090",
  });
  assert.deepEqual(config.dashboard, {
    password: "correct horse battery",
    sessionSecret: "x".repeat(32),
    siteDir: "/home/sprite/site",
    port: 9090,
  });
  assert.throws(() => loadConfig({ ...BASE_ENV, HELD_PORT: "abc" }), /HELD_PORT/);
  assert.throws(() => loadConfig({ ...BASE_ENV, HELD_PORT: "70000" }), /HELD_PORT/);
});

test("loadConfig lists missing env names and rejects invalid addresses", () => {
  assert.throws(
    () => loadConfig({}),
    (error) => {
      assert.ok(error instanceof ConfigError);
      assert.match(error.message, /HELD_BOX_CONN/);
      assert.match(error.message, /HELD_TO_EMAIL/);
      return true;
    },
  );
  assert.throws(
    () => loadConfig({ ...BASE_ENV, HELD_FROM_EMAIL: "Held" }),
    /HELD_FROM_EMAIL is not a valid email/,
  );
  assert.throws(
    () => loadConfig({ ...BASE_ENV, HELD_TO_EMAIL: "not an email" }),
    /HELD_TO_EMAIL is not a valid email/,
  );
  assert.throws(
    () => loadConfig({ ...BASE_ENV, HELD_FROM_EMAIL: "Held <bad>" }),
    /HELD_FROM_EMAIL is not a valid email/,
  );
});
