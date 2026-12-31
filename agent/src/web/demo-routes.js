/**
 * Public routes for the judge demo. The demo cookie only picks an in-memory
 * sandbox session; it grants no access to the owner dashboard.
 */

import { parseCookies } from "./auth.js";
import { HttpError, readJsonBody, sendJson, wantsSecureCookie } from "./http.js";
import { textField } from "./validation.js";
import { WHEN_MINUTE, WHEN_NOW } from "./demo.js";

const DEMO_COOKIE = "held_demo";
const DEMO_COOKIE_MAX_AGE_SEC = 2 * 60 * 60;
const MAX_DEMO_BODY_BYTES = 16 * 1024;
const MAX_SUBJECT_LENGTH = 120;
const MAX_LETTER_LENGTH = 2000;
const MAX_QUESTION_LENGTH = 500;
const MAX_EMAIL_LENGTH = 254;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CAPSULE_ACTION = /^\/api\/demo\/capsules\/([A-Za-z0-9_]+)\/(open|cancel)$/;

function demoSessionCookie(id, { secure = false } = {}) {
  const flags = [
    `${DEMO_COOKIE}=${id}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${DEMO_COOKIE_MAX_AGE_SEC}`,
  ];
  if (secure) flags.push("Secure");
  return flags.join("; ");
}

function parseDemoCapsule(body) {
  const subject = textField(body, "subject", "Subject", { max: MAX_SUBJECT_LENGTH });
  const letter = textField(body, "body", "Letter", { max: MAX_LETTER_LENGTH });
  if (body.email !== undefined && typeof body.email !== "string") {
    throw new HttpError(400, "Email must be text.");
  }
  const email = typeof body.email === "string" ? body.email.trim() : "";
  if (email.length > MAX_EMAIL_LENGTH || (email !== "" && !EMAIL_PATTERN.test(email))) {
    throw new HttpError(400, "Enter a valid email address or leave it blank.");
  }
  if (body.when !== WHEN_NOW && body.when !== WHEN_MINUTE) {
    throw new HttpError(400, "Pick open now or open in one minute.");
  }
  return { subject, body: letter, email, when: body.when };
}

async function handleCreate(ctx, req, res, session) {
  const body = await readJsonBody(req, { maxBytes: MAX_DEMO_BODY_BYTES });
  const input = parseDemoCapsule(body);
  if (input.email) {
    const ip = req.socket.remoteAddress ?? "unknown";
    if (!ctx.demo.canSendEmail(ip)) {
      throw new HttpError(429, "Too many demo emails from this address. Try again later.");
    }
    ctx.demo.recordEmailAttempt(ip);
  }
  const result = await ctx.demo.createCapsule(session, input);
  sendJson(res, 201, { result, state: await ctx.demo.state(session) });
}

async function handleAsk(ctx, req, res, session) {
  const body = await readJsonBody(req, { maxBytes: MAX_DEMO_BODY_BYTES });
  const question = textField(body, "question", "Question", { max: MAX_QUESTION_LENGTH });
  sendJson(res, 200, ctx.demo.ask(session, question));
}

async function handleAction(ctx, req, res, session, id, action) {
  const result =
    action === "open"
      ? await ctx.demo.openCapsule(session, id)
      : ctx.demo.cancelCapsule(session, id);
  sendJson(res, 200, { result, state: await ctx.demo.state(session) });
}

/**
 * Handles one `/api/demo/...` request.
 *
 * @param {{ demo: object }} ctx server context with the demo service
 * @param {object} req Node request
 * @param {object} res Node response
 * @param {URL} url request URL
 * @returns {Promise<void>}
 */
export async function handleDemoRequest(ctx, req, res, url) {
  const cookieId = parseCookies(req.headers?.cookie).get(DEMO_COOKIE) ?? "";
  const { id, session } = ctx.demo.resolveSession(cookieId);
  res.setHeader("Set-Cookie", demoSessionCookie(id, { secure: wantsSecureCookie(req) }));
  const path = url.pathname;

  if (req.method === "GET" && path === "/api/demo/state") {
    sendJson(res, 200, await ctx.demo.state(session));
    return;
  }
  if (req.method === "POST" && path === "/api/demo/capsules") {
    await handleCreate(ctx, req, res, session);
    return;
  }
  if (req.method === "POST" && path === "/api/demo/ask") {
    await handleAsk(ctx, req, res, session);
    return;
  }
  const action = CAPSULE_ACTION.exec(path);
  if (action && req.method === "POST") {
    await handleAction(ctx, req, res, session, action[1], action[2]);
    return;
  }
  sendJson(res, 404, { error: "Not found." });
}
