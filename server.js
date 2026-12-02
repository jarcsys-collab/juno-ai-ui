// Juno's web server on Railway: serves the static site (no build step, no dependencies). Node 22+.
//
//   PORT             set by Railway.
//   FRAME_ANCESTORS  the sites allowed to show Juno inside a frame, e.g. https://onejarc-production.up.railway.app
//                    (comma- or space-separated exact https origins). Empty: only Juno itself (its sign-in frame).
//
// Only the site's own public files are served (PUBLIC below): never this file, package.json or anything else in the repo.
// Every response says nosniff, a strict referrer policy and who may frame it; HTML and juno-config.json are never cached
// stale (no-cache + ETag), so a new deploy shows at once. GET /health answers "ok" for Railway's health check.
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const PUBLIC = new Set(["index.html", "blank.html", "juno-config.json", "Controllers", "Models", "Views", "css", "vendor"]);
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8", ".LICENSE": "text/plain; charset=utf-8"
};

function frameAncestors(value = process.env.FRAME_ANCESTORS || "") {
  const origins = [];
  for (const entry of String(value).split(/[\s,]+/).filter(Boolean)) {
    let url;
    try { url = new URL(entry); } catch { throw new Error(`FRAME_ANCESTORS: "${entry}" isn't a full https address.`); }
    const local = url.protocol === "http:" && url.hostname === "localhost";
    if ((url.protocol !== "https:" && !local) || entry.includes("*") || url.username || url.password || url.search || url.hash || !["", "/"].includes(url.pathname)) {
      throw new Error(`FRAME_ANCESTORS: "${entry}" must be an exact https origin (scheme and host only).`);
    }
    if (!origins.includes(url.origin)) origins.push(url.origin);
  }
  return ["'self'", ...origins].join(" ");
}

function createServer({ frameAncestorsValue = process.env.FRAME_ANCESTORS || "" } = {}) {
  const securityHeaders = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Content-Security-Policy": `frame-ancestors ${frameAncestors(frameAncestorsValue)}`
  };
  const send = (res, status, body, type = "text/plain; charset=utf-8") => {
    res.writeHead(status, { ...securityHeaders, "Content-Type": type, "Cache-Control": "no-store" });
    res.end(body);
  };

  return http.createServer((req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") { res.setHeader("Allow", "GET, HEAD"); return send(res, 405, "Method not allowed"); }
    let pathname;
    try { pathname = decodeURIComponent(new URL(req.url, "http://juno").pathname); } catch { return send(res, 400, "Bad request"); }
    if (pathname === "/health") return send(res, 200, "ok");
    if (pathname.includes("\0")) return send(res, 400, "Bad request");

    let rel = pathname.replace(/^\/+/, "");
    if (rel === "" || rel.endsWith("/")) rel += "index.html";
    // The allow-list is checked on the RESOLVED path: "/Views/..%2fserver.js" decodes to "Views/../server.js", whose first
    // segment looks public but which resolves to server.js.
    const file = path.resolve(ROOT, rel);
    const first = path.relative(ROOT, file).split(path.sep)[0];
    if (!file.startsWith(ROOT + path.sep) || !PUBLIC.has(first)) return send(res, 404, "Not found");

    fs.stat(file, (error, stat) => {
      if (error) return send(res, 404, "Not found");
      if (stat.isDirectory()) { res.writeHead(301, { ...securityHeaders, Location: `${pathname.replace(/\/?$/, "/")}` }); return res.end(); }
      const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
      const headers = { ...securityHeaders, "Content-Type": TYPES[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-cache", ETag: etag };
      if (req.headers["if-none-match"] === etag) { res.writeHead(304, headers); return res.end(); }
      res.writeHead(200, { ...headers, "Content-Length": stat.size });
      if (req.method === "HEAD") return res.end();
      fs.createReadStream(file).pipe(res);
    });
  });
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, "0.0.0.0", () => console.log(`Juno is serving on port ${port}; may be framed by: ${frameAncestors()}`));
}

module.exports = { createServer, frameAncestors };
