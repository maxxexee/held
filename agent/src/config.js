/**
 * Runtime config for the Held agent, parsed once from the environment.
 *
 * Only connection ids and addresses live here. Provider API keys stay at the
 * Sprites gateway and never enter the Sprite.
 */

const DEFAULT_GATEWAY_BASE = "http://sprite.internal/v1/gateway";
const DEFAULT_PINECONE_INDEX = "held";
const DEFAULT_DATA_DIR = "data";
const DEFAULT_LISTEN_MODEL = "nova-3";
const DEFAULT_VOICE_MODEL = "aura-2-thalia-en";
const DEFAULT_SITE_DIR = "site";
const DEFAULT_PORT = 8080;
const MAX_PORT = 65535;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DISPLAY_ADDRESS_PATTERN = /^[^<>]*<([^<>\s@]+@[^<>\s@]+\.[^<>\s@]+)>$/;

const REQUIRED_ENV = [
  ["HELD_BOX_CONN", "box connection id"],
  ["HELD_RESEND_CONN", "resend connection id"],
  ["HELD_PINECONE_CONN", "pinecone connection id"],
  ["HELD_FROM_EMAIL", "sender address"],
  ["HELD_TO_EMAIL", "owner address"],
];

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfigError";
  }
}

function read(env, name) {
  const value = env[name];
  return typeof value === "string" ? value.trim() : "";
}

function requireEmail(value, name) {
  const plain = EMAIL_PATTERN.test(value);
  const withName = DISPLAY_ADDRESS_PATTERN.test(value);
  if (!plain && !withName) {
    throw new ConfigError(`${name} is not a valid email address: ${value}`);
  }
  return value;
}

function parsePort(value) {
  if (value === "") return DEFAULT_PORT;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) {
    throw new ConfigError(`HELD_PORT must be a whole number from 1 to ${MAX_PORT}: ${value}`);
  }
  return port;
}

/**
 * Parses the environment into the config object used by every command.
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {object} config with gateway, connections, email, and Pinecone settings
 * @throws {ConfigError} when a required setting is missing or an address is invalid
 */
export function loadConfig(env = process.env) {
  const missing = REQUIRED_ENV.filter(([name]) => read(env, name) === "").map(
    ([name, role]) => `${name} (${role})`,
  );
  if (missing.length > 0) {
    throw new ConfigError(`missing env: ${missing.join(", ")}`);
  }

  const deepgramId = read(env, "HELD_DEEPGRAM_CONN");

  return {
    gatewayBase: read(env, "HELD_GATEWAY_BASE") || DEFAULT_GATEWAY_BASE,
    connections: {
      box: { provider: "box", id: read(env, "HELD_BOX_CONN") },
      resend: { provider: "resend", id: read(env, "HELD_RESEND_CONN") },
      pinecone: { provider: "pinecone", id: read(env, "HELD_PINECONE_CONN") },
      deepgram: deepgramId ? { provider: "deepgram", id: deepgramId } : null,
    },
    email: {
      from: requireEmail(read(env, "HELD_FROM_EMAIL"), "HELD_FROM_EMAIL"),
      to: requireEmail(read(env, "HELD_TO_EMAIL"), "HELD_TO_EMAIL"),
    },
    deepgramModels: {
      listenModel: read(env, "HELD_DEEPGRAM_LISTEN_MODEL") || DEFAULT_LISTEN_MODEL,
      voiceModel: read(env, "HELD_DEEPGRAM_VOICE_MODEL") || DEFAULT_VOICE_MODEL,
    },
    pineconeIndex: read(env, "HELD_PINECONE_INDEX") || DEFAULT_PINECONE_INDEX,
    dataDir: read(env, "HELD_DATA_DIR") || DEFAULT_DATA_DIR,
    dashboard: {
      password: read(env, "HELD_DASHBOARD_PASSWORD"),
      sessionSecret: read(env, "HELD_SESSION_SECRET"),
      siteDir: read(env, "HELD_SITE_DIR") || DEFAULT_SITE_DIR,
      port: parsePort(read(env, "HELD_PORT")),
    },
  };
}
