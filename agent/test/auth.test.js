import test from "node:test";
import assert from "node:assert/strict";
import {
  AuthError,
  SESSION_COOKIE,
  clearSessionCookie,
  createAuth,
  createLoginLimiter,
  parseCookies,
  sessionCookie,
  sessionToken,
} from "../src/web/auth.js";

const PASSWORD = "test-password-123";
const SECRET = "s".repeat(48);

test("createAuth rejects a short password or missing secret", () => {
  assert.throws(() => createAuth({ password: "short", sessionSecret: SECRET }), AuthError);
  assert.throws(() => createAuth({ password: PASSWORD, sessionSecret: "" }), AuthError);
});

test("checkPassword compares the owner password", () => {
  const auth = createAuth({ password: PASSWORD, sessionSecret: SECRET });
  assert.equal(auth.checkPassword(PASSWORD), true);
  assert.equal(auth.checkPassword("wrong-password-123"), false);
  assert.equal(auth.checkPassword(undefined), false);
});

test("session tokens verify, expire, and reject tampering", () => {
  let now = 1_000_000;
  const auth = createAuth({
    password: PASSWORD,
    sessionSecret: SECRET,
    nowMs: () => now,
    sessionMs: 1000,
  });
  const token = auth.issueToken();
  assert.equal(auth.verifyToken(token), true);
  assert.equal(auth.verifyToken(`${token}x`), false);
  assert.equal(auth.verifyToken(token.replace(/\.[^.]+$/, ".bad")), false);
  now += 1001;
  assert.equal(auth.verifyToken(token), false);
  assert.equal(auth.verifyToken("not-a-token"), false);
});

test("authenticate reads the session cookie and cookie flags are strict", () => {
  const auth = createAuth({ password: PASSWORD, sessionSecret: SECRET });
  const token = auth.issueToken();
  const request = { headers: { cookie: `other=1; ${SESSION_COOKIE}=${token}` } };
  assert.equal(auth.authenticate(request), true);
  assert.equal(auth.authenticate({ headers: {} }), false);
  assert.deepEqual([...parseCookies("a=1; b=2")], [["a", "1"], ["b", "2"]]);
  const header = sessionCookie(token);
  assert.match(header, /HttpOnly/);
  assert.match(header, /SameSite=Strict/);
  assert.match(header, /Path=\//);
  assert.match(sessionCookie(token, { secure: true }), /; Secure/);
  assert.match(clearSessionCookie(), /Max-Age=0/);
});

test("revokeToken ends one session and leaves new sessions valid", () => {
  const auth = createAuth({ password: PASSWORD, sessionSecret: SECRET });
  const first = auth.issueToken();
  const second = auth.issueToken();
  const request = { headers: { cookie: `held_session=${first}` } };
  assert.equal(sessionToken(request), first);
  assert.equal(auth.authenticate(request), true);
  assert.equal(auth.revokeToken(first), true);
  assert.equal(auth.revokeToken(first), false);
  assert.equal(auth.authenticate(request), false);
  assert.equal(auth.verifyToken(second), true);
  assert.equal(auth.revokeToken("not-a-token"), false);
});

test("login limiter blocks after five failures and resets after the window", () => {
  let now = 1000;
  const limiter = createLoginLimiter({ nowMs: () => now, windowMs: 5000 });
  for (let i = 0; i < 5; i += 1) limiter.recordFailure("ip");
  assert.equal(limiter.isBlocked("ip"), true);
  assert.equal(limiter.isBlocked("other"), false);
  now += 5001;
  assert.equal(limiter.isBlocked("ip"), false);
  limiter.recordFailure("ip");
  limiter.reset("ip");
  assert.equal(limiter.isBlocked("ip"), false);
});
