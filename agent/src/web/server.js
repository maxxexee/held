/**
 * Held web server: the public landing page plus the password-protected
 * dashboard API. One process serves both from the site directory.
 */

import { createServer } from "node:http";
import { resolve } from "node:path";
import { createAuth, createLoginLimiter } from "./auth.js";
import { HttpError, applySecurityHeaders, isSameOrigin, sendJson } from "./http.js";
import { serveStatic } from "./static.js";
import { createApi } from "./routes.js";
import { createDemoService } from "./demo.js";

function createRequestHandler({ handleApi, siteDir, logger }) {
  return async (req, res) => {
    try {
      applySecurityHeaders(res);
      const url = new URL(req.url ?? "/", "http://held.local");
      if (url.pathname.startsWith("/api/")) {
        if (req.method !== "GET" && req.method !== "HEAD" && !isSameOrigin(req)) {
          sendJson(res, 403, { error: "Request blocked." });
          return;
        }
        await handleApi(req, res, url);
        return;
      }
      await serveStatic(req, res, siteDir, url.pathname);
    } catch (error) {
      logger.error(`[held-web] ${req.method} ${req.url}: ${error.message}`);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (error instanceof HttpError) sendJson(res, error.status, { error: error.message });
      else sendJson(res, 500, { error: "Something went wrong on the Sprite." });
    }
  };
}

/**
 * Creates an HTTP server bound to one runtime and config.
 *
 * @param {{ runtime: object, config: object, nowMs?: () => number, logger?: object }} options
 * @returns {{ server: object, auth: object, limiter: object }}
 */
export function createHeldServer({ runtime, config, nowMs = Date.now, logger = console }) {
  const auth = createAuth({
    password: config.dashboard?.password,
    sessionSecret: config.dashboard?.sessionSecret,
    nowMs,
  });
  const limiter = createLoginLimiter({ nowMs });
  const siteDir = resolve(config.dashboard.siteDir);
  const demo = createDemoService({ resend: runtime.resend, clock: runtime.clock });
  const handleApi = createApi({ runtime, auth, limiter, demo, dataDir: config.dataDir, logger });
  const server = createServer(createRequestHandler({ handleApi, siteDir, logger }));
  return { server, auth, limiter };
}

/**
 * Starts listening and returns the URL plus a close function.
 *
 * @param {object} options runtime, config, listen host and port, clock, and logger
 * @returns {Promise<{ server: object, port: number, url: string, close: Function }>}
 */
export async function startHeldServer({
  runtime,
  config,
  host = "0.0.0.0",
  port = config.dashboard.port,
  nowMs = Date.now,
  logger = console,
}) {
  const { server } = createHeldServer({ runtime, config, nowMs, logger });
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolveListen();
    });
  });
  const address = server.address();
  const displayHost = host === "0.0.0.0" ? "127.0.0.1" : host;
  return {
    server,
    port: address.port,
    url: `http://${displayHost}:${address.port}`,
    close: () =>
      new Promise((resolveClose, reject) => {
        server.close((error) => (error ? reject(error) : resolveClose()));
      }),
  };
}
