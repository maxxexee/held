/**
 * Static file serving for the landing page and dashboard files. Only known
 * page routes and direct files under /assets are reachable.
 */

import { readFile, stat } from "node:fs/promises";
import { extname, resolve, sep } from "node:path";

const STATIC_TYPES = new Map([
  [".html", "text/html; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".ico", "image/x-icon"],
  [".txt", "text/plain; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".woff2", "font/woff2"],
]);

const PAGE_ROUTES = new Map([
  ["/", "/index.html"],
  ["/index.html", "/index.html"],
  ["/styles.css", "/styles.css"],
  ["/main.js", "/main.js"],
  ["/dashboard", "/dashboard.html"],
  ["/dashboard/", "/dashboard.html"],
  ["/dashboard.html", "/dashboard.html"],
  ["/dashboard.css", "/dashboard.css"],
  ["/dashboard.js", "/dashboard.js"],
  ["/dashboard-view.js", "/dashboard-view.js"],
  ["/dashboard-memory.js", "/dashboard-memory.js"],
  ["/demo", "/demo.html"],
  ["/demo/", "/demo.html"],
  ["/demo.html", "/demo.html"],
  ["/demo.css", "/demo.css"],
  ["/demo.js", "/demo.js"],
  ["/favicon.ico", "/assets/favicon.svg"],
]);

const ASSET_ROUTE = /^\/assets\/[A-Za-z0-9._-]+$/;

function noStoreText(res, status, text) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(text);
}

function staticFileFor(siteDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const mapped = PAGE_ROUTES.get(decoded) ?? (ASSET_ROUTE.test(decoded) ? decoded : null);
  if (!mapped) return null;
  const root = resolve(siteDir);
  const filePath = resolve(root, `.${mapped}`);
  if (!filePath.startsWith(`${root}${sep}`)) return null;
  return filePath;
}

async function sendFile(req, res, filePath) {
  try {
    const info = await stat(filePath);
    if (!info.isFile()) {
      noStoreText(res, 404, "Not found");
      return;
    }
    const body = await readFile(filePath);
    res.writeHead(200, {
      "Content-Type": STATIC_TYPES.get(extname(filePath).toLowerCase()) ?? "application/octet-stream",
      "Content-Length": body.length,
      "Cache-Control": filePath.endsWith(".html") ? "no-cache" : "public, max-age=3600",
    });
    if (req.method === "HEAD") res.end();
    else res.end(body);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") noStoreText(res, 404, "Not found");
    else throw error;
  }
}

/**
 * Serves one known page or asset from the site directory.
 *
 * @param {object} req Node request
 * @param {object} res Node response
 * @param {string} siteDir directory holding the landing page and dashboard files
 * @param {string} pathname URL pathname
 * @returns {Promise<void>}
 */
export async function serveStatic(req, res, siteDir, pathname) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    noStoreText(res, 405, "Method not allowed");
    return;
  }
  const filePath = staticFileFor(siteDir, pathname);
  if (!filePath) {
    noStoreText(res, 404, "Not found");
    return;
  }
  await sendFile(req, res, filePath);
}
