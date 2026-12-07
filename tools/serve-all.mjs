#!/usr/bin/env node
// Serves all five sites on their own local origins with the spec skill's server, which
// sends the CORS header on the public files. Stop with Ctrl+C. Works on Windows.
//   node tools/serve-all.mjs            serve
//   node tools/serve-all.mjs --log      also write logs/<site>.jsonl (paths, origins, no secrets)
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(ROOT, "sites.config.json"), "utf8"));
const urls = config.environments.local;
const log = process.argv.includes("--log");
if (log) mkdirSync(join(ROOT, "logs"), { recursive: true });
const sites = [{ id: "navigator", folder: config.navigator.folder }, ...config.programs.map((p) => ({ id: p.id, folder: p.folder }))];
const children = [];
for (const s of sites) {
  const url = new URL(urls[s.id]);
  const argv = [join(ROOT, "vendor/agentify-website/scripts/serve_site.mjs"), join(ROOT, s.folder), "--port", url.port, "--open-as", url.hostname];
  if (log) argv.push("--log", join(ROOT, "logs", `${s.id}.jsonl`));
  const child = spawn(process.execPath, argv, { stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (d) => process.stdout.write(`[${s.id}] ${d}`));
  child.stderr.on("data", (d) => process.stderr.write(`[${s.id}] ${d}`));
  child.on("exit", (code) => { if (code) { console.error(`[${s.id}] stopped (exit ${code}). Is port ${url.port} already in use? Change it in sites.config.json and run node tools/generate.mjs.`); } });
  children.push(child);
}
const stop = () => { for (const c of children) c.kill(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
console.log(`Open the navigator at ${urls.navigator}/`);
