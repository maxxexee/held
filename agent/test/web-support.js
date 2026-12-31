/**
 * Shared helpers for dashboard server tests: a temp site directory, a fake
 * runtime behind a real HTTP listener, and small request and sign-in helpers.
 */

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startHeldServer } from "../src/web/server.js";
import { fakeRuntime } from "./support.js";

export const PASSWORD = "test-password-123";
const SECRET = "s".repeat(48);

export function testConfig({ siteDir, dataDir }) {
  return {
    gatewayBase: "http://gw.test",
    connections: {},
    email: { from: "held@demo.test", to: "owner@example.com" },
    deepgramModels: { listenModel: "nova-3", voiceModel: "aura-2-thalia-en" },
    pineconeIndex: "held",
    dataDir,
    dashboard: { password: PASSWORD, sessionSecret: SECRET, siteDir, port: 0 },
  };
}

export async function setup(t, runtimeOverrides = {}) {
  const root = mkdtempSync(join(tmpdir(), "held-web-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const siteDir = join(root, "site");
  const dataDir = join(root, "data");
  mkdirSync(join(siteDir, "assets"), { recursive: true });
  mkdirSync(dataDir);
  writeFileSync(join(siteDir, "index.html"), "<!doctype html><title>Held</title>");
  writeFileSync(join(siteDir, "styles.css"), "body{}");
  writeFileSync(join(siteDir, "main.js"), "globalThis.landing = 1;");
  writeFileSync(join(siteDir, "dashboard.html"), "<!doctype html><title>Held dashboard</title>");
  writeFileSync(join(siteDir, "dashboard.css"), "body{}");
  writeFileSync(join(siteDir, "dashboard.js"), "globalThis.held = 1;");
  writeFileSync(join(siteDir, "dashboard-view.js"), "export const held = 1;");
  writeFileSync(join(siteDir, "dashboard-memory.js"), "export const held = 1;");
  writeFileSync(join(siteDir, "demo.html"), "<!doctype html><title>Held judge demo</title>");
  writeFileSync(join(siteDir, "demo.css"), "body{}");
  writeFileSync(join(siteDir, "demo.js"), "globalThis.heldDemo = 1;");
  writeFileSync(join(siteDir, "secret.txt"), "secret");
  writeFileSync(join(siteDir, "assets", "favicon.svg"), "<svg></svg>");
  const runtime = fakeRuntime(runtimeOverrides);
  const started = await startHeldServer({
    runtime,
    config: testConfig({ siteDir, dataDir }),
    host: "127.0.0.1",
    port: 0,
    logger: { error: () => {} },
  });
  t.after(() => started.close());
  return { base: started.url, runtime, dataDir };
}

export async function call(base, path, { method = "GET", body, cookie, headers = {} } = {}) {
  const init = { method, headers: { ...headers }, redirect: "manual" };
  if (body !== undefined) {
    init.headers["Content-Type"] = init.headers["Content-Type"] ?? "application/json";
    init.body = typeof body === "string" ? body : JSON.stringify(body);
  }
  if (cookie) init.headers.Cookie = cookie;
  const response = await fetch(`${base}${path}`, init);
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, headers: response.headers, json, text };
}

export async function signIn(base) {
  const response = await call(base, "/api/login", { method: "POST", body: { password: PASSWORD } });
  assert.equal(response.status, 200);
  const header = response.headers.get("set-cookie") ?? "";
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Strict/);
  return header.split(";")[0];
}
