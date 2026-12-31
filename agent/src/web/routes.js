/**
 * Dashboard API: session, overview, capsules, memories, and sign-in. Every
 * action calls the same domain functions as the CLI, so rules and status
 * changes have one implementation.
 */

import { HttpError, readJsonBody, sendJson, wantsSecureCookie } from "./http.js";
import { clearSessionCookie, sessionCookie, sessionToken } from "./auth.js";
import { RuleError } from "../rules.js";
import {
  CapsuleError,
  MODE_SETTLE,
  cancelCapsule,
  createCapsule,
  sendLaterRule,
  settleRule,
} from "../capsules.js";
import { openCapsule } from "../release.js";
import { MemoryError, ask, forget, remember } from "../memory.js";
import { GatewayError } from "../gateway.js";
import { BoxError } from "../providers/box.js";
import { PineconeError } from "../providers/pinecone.js";
import { ResendError } from "../providers/resend.js";
import { parseFileInput, parseNewCapsule, textField } from "./validation.js";
import { buildOverview, capsuleSummary } from "./overview.js";
import { DemoError } from "./demo.js";
import { handleDemoRequest } from "./demo-routes.js";

const MAX_TITLE_LENGTH = 200;
const MAX_TEXT_LENGTH = 20000;
const MAX_QUESTION_LENGTH = 1000;
const DEFAULT_TOP_K = 3;
const CAPSULE_ACTION = /^\/api\/capsules\/([A-Za-z0-9_]+)\/(open|cancel)$/;
const MEMORY_ACTION = /^\/api\/memories\/([A-Za-z0-9_]+)\/forget$/;

function isUpstream(error) {
  return (
    error instanceof GatewayError ||
    error instanceof BoxError ||
    error instanceof PineconeError ||
    error instanceof ResendError
  );
}

function capsuleErrorStatus(message) {
  if (message.startsWith("capsule not found")) return 404;
  if (message.includes("not held")) return 409;
  return 400;
}

function sendApiError(res, error, logger) {
  if (error instanceof HttpError) {
    sendJson(res, error.status, { error: error.message });
    return true;
  }
  if (error instanceof CapsuleError) {
    sendJson(res, capsuleErrorStatus(error.message), { error: error.message });
    return true;
  }
  if (error instanceof RuleError || error instanceof MemoryError) {
    sendJson(res, 400, { error: error.message });
    return true;
  }
  if (error instanceof DemoError) {
    sendJson(res, error.status, { error: error.message });
    return true;
  }
  if (isUpstream(error)) {
    logger.error(`[held-web] ${error.name}: ${error.message}`);
    sendJson(res, 502, { error: "A connected service did not answer. Try again." });
    return true;
  }
  return false;
}

async function handleLogin(ctx, req, res) {
  const ip = req.socket.remoteAddress ?? "unknown";
  if (ctx.limiter.isBlocked(ip)) {
    sendJson(res, 429, { error: "Too many tries. Wait five minutes and try again." });
    return;
  }
  const body = await readJsonBody(req);
  const password = typeof body.password === "string" ? body.password : "";
  if (!ctx.auth.checkPassword(password)) {
    ctx.limiter.recordFailure(ip);
    sendJson(res, 401, { error: "Wrong password." });
    return;
  }
  ctx.limiter.reset(ip);
  const token = ctx.auth.issueToken();
  sendJson(res, 200, { ok: true }, {
    "Set-Cookie": sessionCookie(token, { secure: wantsSecureCookie(req) }),
  });
}

function handleSession(ctx, req, res) {
  sendJson(res, 200, { authenticated: ctx.auth.authenticate(req) });
}

function handleLogout(ctx, req, res) {
  const token = sessionToken(req);
  if (token) ctx.auth.revokeToken(token);
  sendJson(res, 200, { ok: true }, {
    "Set-Cookie": clearSessionCookie({ secure: wantsSecureCookie(req) }),
  });
}

async function handleOverview(ctx, req, res) {
  sendJson(res, 200, await buildOverview(ctx));
}

async function handleCreateCapsule(ctx, req, res) {
  const body = await readJsonBody(req);
  const input = parseNewCapsule(body, { nowMs: ctx.runtime.clock.nowMs() });
  let boxFileIds = [];
  if (input.file) {
    const saved = await ctx.runtime.box.uploadFile(input.file);
    boxFileIds = [saved.id];
  }
  const rule =
    input.mode === MODE_SETTLE
      ? settleRule(input.opensAt, boxFileIds[0], input.file?.name)
      : sendLaterRule(input.opensAt);
  const capsule = createCapsule(
    { store: ctx.runtime.store, clock: ctx.runtime.clock },
    {
      mode: input.mode,
      to: ctx.runtime.email.to,
      subject: input.subject,
      body: input.body,
      boxFileIds,
      rule,
    },
  );
  sendJson(res, 201, { capsule: capsuleSummary(capsule) });
}

async function handleCapsuleAction(ctx, req, res, id, action) {
  if (action === "open") {
    const result = await openCapsule(ctx.runtime, id);
    sendJson(res, 200, {
      kind: result.kind,
      message: result.message,
      capsule: capsuleSummary(result.capsule),
    });
    return;
  }
  const updated = await cancelCapsule({ store: ctx.runtime.store }, id);
  sendJson(res, 200, {
    message: `Cancelled ${updated.id}. It will not be sent.`,
    capsule: capsuleSummary(updated),
  });
}

async function handleRemember(ctx, req, res) {
  const body = await readJsonBody(req);
  const title = textField(body, "title", "Title", { max: MAX_TITLE_LENGTH });
  const text = textField(body, "text", "Memory", { max: MAX_TEXT_LENGTH, required: false });
  const file = parseFileInput(body.file);
  const audio = parseFileInput(body.audio);
  if (text === "" && !file && !audio) {
    throw new HttpError(400, "Add text, a file, or an audio note.");
  }
  const result = await remember(ctx.runtime, {
    title,
    text,
    files: file ? [file] : [],
    audio,
  });
  sendJson(res, 201, {
    memory: {
      id: result.id,
      title: result.title,
      indexed: result.indexed,
      fileCount: result.fileCount,
    },
  });
}

async function handleForgetMemory(ctx, req, res, id) {
  const result = await forget(ctx.runtime, id);
  sendJson(res, 200, {
    message: `Forgot ${result.id}. Search will not return it. The Box file stays.`,
    memory: { id: result.id, deleted: result.deleted },
  });
}

async function handleAsk(ctx, req, res) {
  const body = await readJsonBody(req);
  const question = textField(body, "question", "Question", { max: MAX_QUESTION_LENGTH });
  const result = await ask(ctx.runtime, { question, topK: DEFAULT_TOP_K, voice: false });
  sendJson(res, 200, {
    answer: result.answer,
    matches: result.matches.map((match) => ({
      id: match.id,
      title: match.title ?? null,
      text: match.text,
      score: match.score ?? null,
    })),
  });
}

const PUBLIC_ROUTES = new Map([
  ["GET /api/session", handleSession],
  ["POST /api/login", handleLogin],
  ["POST /api/logout", handleLogout],
]);

const AUTH_ROUTES = new Map([
  ["GET /api/overview", handleOverview],
  ["POST /api/capsules", handleCreateCapsule],
  ["POST /api/remember", handleRemember],
  ["POST /api/ask", handleAsk],
]);

async function dispatch(ctx, req, res, url) {
  if (url.pathname.startsWith("/api/demo/")) {
    await handleDemoRequest(ctx, req, res, url);
    return;
  }
  const key = `${req.method} ${url.pathname}`;
  const openHandler = PUBLIC_ROUTES.get(key);
  if (openHandler) {
    await openHandler(ctx, req, res);
    return;
  }
  if (!ctx.auth.authenticate(req)) {
    sendJson(res, 401, { error: "Sign in first." });
    return;
  }
  const handler = AUTH_ROUTES.get(key);
  if (handler) {
    await handler(ctx, req, res);
    return;
  }
  const action = CAPSULE_ACTION.exec(url.pathname);
  if (action && req.method === "POST") {
    await handleCapsuleAction(ctx, req, res, action[1], action[2]);
    return;
  }
  const memoryAction = MEMORY_ACTION.exec(url.pathname);
  if (memoryAction && req.method === "POST") {
    await handleForgetMemory(ctx, req, res, memoryAction[1]);
    return;
  }
  sendJson(res, 404, { error: "Not found." });
}

/**
 * Creates the API handler for one runtime and auth setup.
 *
 * @param {{ runtime: object, auth: object, limiter: object, dataDir: string, logger?: object }} ctx
 * @returns {(req: object, res: object, url: URL) => Promise<void>} API handler
 */
export function createApi(ctx) {
  return async function handleApi(req, res, url) {
    try {
      await dispatch(ctx, req, res, url);
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (!sendApiError(res, error, ctx.logger ?? console)) throw error;
    }
  };
}
