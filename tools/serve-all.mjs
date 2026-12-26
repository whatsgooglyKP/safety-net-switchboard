#!/usr/bin/env node
// Serves all five sites on their own local origins, with the same headers production
// uses (_headers: CORS on public agent files, page/bridge CSP, worker CSP).
// Stop with Ctrl+C. Works on Windows.
//   node tools/serve-all.mjs            serve
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startHeaderServer } from "./serve-headers.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(ROOT, "sites.config.json"), "utf8"));
const urls = config.environments.local;
const sites = [{ id: "navigator", folder: config.navigator.folder }, ...config.programs.map((p) => ({ id: p.id, folder: p.folder }))];
const servers = [];
for (const s of sites) {
  const url = new URL(urls[s.id]);
  const host = url.hostname === "localhost" ? "127.0.0.1" : url.hostname;
  // localhost and 127.0.0.1 are different browser sites, which is what the local
  // origins rely on. Bind both loopback names when the URL says localhost.
  const server = await startHeaderServer({ folder: join(ROOT, s.folder), host: url.hostname === "localhost" ? "localhost" : host, port: Number(url.port) });
  servers.push(server);
  console.log(`[${s.id}] http://${url.hostname}:${url.port}/`);
}
const stop = () => { for (const server of servers) server.close(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
console.log(`Open the navigator at ${urls.navigator}/`);
