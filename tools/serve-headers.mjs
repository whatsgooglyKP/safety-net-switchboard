#!/usr/bin/env node
// Serves one site folder with the same headers production uses: each site's _headers
// file, including CORS on the public agent files and the page/bridge CSPs.
// Works on Windows. Used by serve-all.mjs and the header/CSP browser test.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
};

export function parseHeadersFile(text) {
  const rules = [];
  let path = null;
  for (const raw of String(text || "").split(/\r?\n/)) {
    if (!raw.trim()) continue;
    if (!raw.startsWith(" ") && !raw.startsWith("\t")) {
      path = raw.trim();
      continue;
    }
    const line = raw.trim();
    const cut = line.indexOf(":");
    if (!path || cut < 1) continue;
    rules.push({ path, name: line.slice(0, cut).trim(), value: line.slice(cut + 1).trim() });
  }
  return rules;
}

export function headersFor(rules, urlPath) {
  const headers = {};
  for (const rule of rules) {
    if (pathMatches(rule.path, urlPath)) headers[rule.name] = rule.value;
  }
  return headers;
}

function pathMatches(pattern, urlPath) {
  if (pattern === urlPath) return true;
  if (pattern.endsWith("/*")) {
    const prefix = pattern.slice(0, -1);
    return urlPath.startsWith(prefix);
  }
  if (pattern === "/*") return true;
  return false;
}

export async function startHeaderServer({ folder, host = "127.0.0.1", port }) {
  const root = resolve(folder);
  const rules = parseHeadersFile(await readFile(join(root, "_headers"), "utf8").catch(() => ""));
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", `http://${host}`);
      let urlPath = decodeURIComponent(url.pathname);
      if (urlPath.endsWith("/")) urlPath += "index.html";
      const file = resolve(root, `.${normalize(urlPath)}`);
      if (file !== root && !file.startsWith(root + sep)) {
        res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Forbidden");
        return;
      }
      let target = file;
      const info = await stat(target).catch(() => null);
      if (info?.isDirectory()) target = join(target, "index.html");
      const body = await readFile(target);
      const headers = {
        "Content-Type": TYPES[extname(target).toLowerCase()] || "application/octet-stream",
        ...headersFor(rules, urlPath === "/index.html" ? "/" : urlPath),
        ...headersFor(rules, url.pathname),
      };
      res.writeHead(200, headers);
      res.end(body);
    } catch {
      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not found");
    }
  });
  await new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolveListen);
  });
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const folder = process.argv[2];
  const port = Number(process.argv[3] || 8080);
  const host = process.argv[4] || "127.0.0.1";
  if (!folder) {
    console.error("Usage: node tools/serve-headers.mjs <site folder> <port> [host]");
    process.exit(2);
  }
  await startHeaderServer({ folder, host, port });
  console.log(`Serving ${folder} at http://${host}:${port}/ with production headers`);
}
