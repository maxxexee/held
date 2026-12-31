/**
 * Dashboard auth: one owner password, HMAC-signed session cookies, and a
 * small in-memory limiter for failed sign-ins. No dependencies.
 *
 * Logout adds the token nonce to a revoked set until the token expires. The
 * set is in memory, so a server restart clears it; rotating
 * HELD_SESSION_SECRET ends every session.
 */

import { Buffer } from "node:buffer";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "held_session";
const SESSION_MAX_AGE_SEC = 7 * 24 * 60 * 60;
const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_SEC * 1000;
const MIN_PASSWORD_LENGTH = 12;
const MIN_SECRET_LENGTH = 32;
const MAX_TOKEN_LENGTH = 512;
const MAX_LIMITER_ENTRIES = 500;

export class AuthError extends Error {
  constructor(message) {
    super(message);
    this.name = "AuthError";
  }
}

function sha256(value) {
  return createHash("sha256").update(value, "utf8").digest();
}

function safeEqualText(left, right) {
  return timingSafeEqual(sha256(left), sha256(right));
}

/**
 * Parses a Cookie request header into a name to value map.
 *
 * @param {string | undefined} header raw Cookie header
 * @returns {Map<string, string>} parsed cookies
 */
export function parseCookies(header) {
  const cookies = new Map();
  if (typeof header !== "string") return cookies;
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index === -1) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name) cookies.set(name, value);
  }
  return cookies;
}

/**
 * Reads the session token from a request cookie header.
 *
 * @param {object} request Node request
 * @returns {string} session token, or an empty string
 */
export function sessionToken(request) {
  return parseCookies(request.headers?.cookie).get(SESSION_COOKIE) ?? "";
}

function signToken(sessionSecret, body) {
  return createHmac("sha256", sessionSecret).update(body).digest("base64url");
}

function pruneRevoked(revoked, now) {
  for (const [nonce, expiresAt] of revoked) {
    if (expiresAt <= now) revoked.delete(nonce);
  }
}

function readToken(token, { sessionSecret, nowMs, revoked }) {
  if (typeof token !== "string" || token.length > MAX_TOKEN_LENGTH) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [expiresText, nonce, signature] = parts;
  const expiresAt = Number(expiresText);
  if (!Number.isInteger(expiresAt) || expiresAt <= nowMs() || !nonce) return null;
  const expected = signToken(sessionSecret, `${expiresText}.${nonce}`);
  if (expected.length !== signature.length) return null;
  if (!timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) return null;
  if (revoked.has(nonce)) return null;
  return { expiresAt, nonce };
}

function mintToken({ sessionSecret, nowMs, sessionMs, revoked }) {
  const now = nowMs();
  pruneRevoked(revoked, now);
  const expiresAt = now + sessionMs;
  const nonce = randomBytes(12).toString("base64url");
  const body = `${expiresAt}.${nonce}`;
  return `${body}.${signToken(sessionSecret, body)}`;
}

function revokeSessionToken(token, context) {
  const parsed = readToken(token, context);
  if (!parsed) return false;
  pruneRevoked(context.revoked, context.nowMs());
  context.revoked.set(parsed.nonce, parsed.expiresAt);
  return true;
}

function createTokens({ sessionSecret, nowMs, sessionMs }) {
  const revoked = new Map();
  const context = { sessionSecret, nowMs, revoked };
  return {
    issueToken: () => mintToken({ ...context, sessionMs }),
    verifyToken: (token) => readToken(token, context) !== null,
    revokeToken: (token) => revokeSessionToken(token, context),
  };
}

/**
 * Builds auth helpers bound to one password and one signing secret.
 *
 * @param {{ password: string, sessionSecret: string, nowMs?: () => number, sessionMs?: number }} options
 * @returns {object} auth helpers: checkPassword, issueToken, verifyToken,
 *   revokeToken, and authenticate
 * @throws {AuthError} when the password or signing secret is missing or too short
 */
export function createAuth({
  password,
  sessionSecret,
  nowMs = Date.now,
  sessionMs = SESSION_MAX_AGE_MS,
}) {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    const message = `HELD_DASHBOARD_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters`;
    throw new AuthError(message);
  }
  if (typeof sessionSecret !== "string" || sessionSecret.length < MIN_SECRET_LENGTH) {
    throw new AuthError(`HELD_SESSION_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);
  }
  const { issueToken, verifyToken, revokeToken } = createTokens({ sessionSecret, nowMs, sessionMs });

  function checkPassword(input) {
    if (typeof input !== "string") return false;
    return safeEqualText(input, password);
  }

  function authenticate(request) {
    const token = sessionToken(request);
    return token ? verifyToken(token) : false;
  }

  return { checkPassword, issueToken, verifyToken, revokeToken, authenticate };
}

/**
 * Builds a Set-Cookie header value for a signed-in session.
 *
 * @param {string} token signed session token
 * @param {{ secure?: boolean }} [options] add the Secure flag behind HTTPS
 * @returns {string} Set-Cookie header value
 */
export function sessionCookie(token, { secure = false } = {}) {
  const flags = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${SESSION_MAX_AGE_SEC}`,
  ];
  if (secure) flags.push("Secure");
  return flags.join("; ");
}

/**
 * Builds a Set-Cookie header value that clears the session cookie.
 *
 * @param {{ secure?: boolean }} [options] add the Secure flag behind HTTPS
 * @returns {string} Set-Cookie header value
 */
export function clearSessionCookie({ secure = false } = {}) {
  const flags = [
    `${SESSION_COOKIE}=`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    "Max-Age=0",
  ];
  if (secure) flags.push("Secure");
  return flags.join("; ");
}

/**
 * Counts failed sign-ins per key inside a rolling window.
 *
 * @param {{ maxAttempts?: number, windowMs?: number, nowMs?: () => number }} [options]
 * @returns {{ isBlocked: Function, recordFailure: Function, reset: Function }}
 */
export function createLoginLimiter({
  maxAttempts = 5,
  windowMs = 5 * 60 * 1000,
  nowMs = Date.now,
} = {}) {
  const entries = new Map();

  function prune(now) {
    for (const [key, entry] of entries) {
      if (entry.resetAt <= now) entries.delete(key);
    }
  }

  return {
    isBlocked(key) {
      const now = nowMs();
      if (entries.size > MAX_LIMITER_ENTRIES) prune(now);
      const entry = entries.get(key);
      if (!entry) return false;
      if (entry.resetAt <= now) {
        entries.delete(key);
        return false;
      }
      return entry.count >= maxAttempts;
    },
    recordFailure(key) {
      const now = nowMs();
      const entry = entries.get(key);
      if (!entry || entry.resetAt <= now) {
        entries.set(key, { count: 1, resetAt: now + windowMs });
      } else {
        entry.count += 1;
      }
    },
    reset(key) {
      entries.delete(key);
    },
  };
}
