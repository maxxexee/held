/**
 * HTTP helpers for the dashboard server: security headers, JSON responses and
 * request bodies, and same-origin checks.
 */

export const MAX_JSON_BYTES = 12 * 1024 * 1024;

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src 'self' data:",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

/**
 * Adds baseline security headers to every response.
 *
 * @param {object} res Node response
 */
export function applySecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", CONTENT_SECURITY_POLICY);
}

/**
 * True when the request arrived over HTTPS, directly or through the proxy.
 *
 * @param {object} req Node request
 * @returns {boolean} whether cookies should carry the Secure flag
 */
export function wantsSecureCookie(req) {
  const proto = String(req.headers["x-forwarded-proto"] ?? "").split(",")[0].trim();
  return proto === "https" || Boolean(req.socket?.encrypted);
}

/**
 * Rejects cross-site browser writes. Requests without an Origin header (CLI,
 * curl, tests) pass; the SameSite cookie is the second line of defense.
 *
 * @param {object} req Node request
 * @returns {boolean} true when the Origin host matches this server
 */
export function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  let originHost;
  try {
    originHost = new URL(origin).host;
  } catch {
    return false;
  }
  const hosts = [req.headers.host, req.headers["x-forwarded-host"]].filter(
    (value) => typeof value === "string" && value !== "",
  );
  return hosts.includes(originHost);
}

/**
 * Writes a JSON response with no store caching.
 *
 * @param {object} res Node response
 * @param {number} status HTTP status
 * @param {unknown} body JSON value
 * @param {Record<string, string>} [headers] extra headers
 */
export function sendJson(res, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(payload),
    "Cache-Control": "no-store",
    ...headers,
  });
  res.end(payload);
}

/**
 * Reads and parses a bounded JSON request body. Bytes beyond the limit are
 * drained and dropped so the client still receives a clean 413 response.
 *
 * @param {object} req Node request
 * @param {{ maxBytes?: number }} [options] body limit
 * @returns {Promise<object>} parsed JSON object
 * @throws {HttpError} on wrong content type, oversized body, or bad JSON
 */
export async function readJsonBody(req, { maxBytes = MAX_JSON_BYTES } = {}) {
  const type = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
  if (type !== "application/json") {
    throw new HttpError(415, "Send JSON with Content-Type: application/json.");
  }
  const chunks = [];
  let total = 0;
  let tooLarge = false;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      tooLarge = true;
      continue;
    }
    chunks.push(chunk);
  }
  if (tooLarge) throw new HttpError(413, "That request is too large.");
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "The request body is not valid JSON.");
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new HttpError(400, "The request body must be a JSON object.");
  }
  return data;
}
