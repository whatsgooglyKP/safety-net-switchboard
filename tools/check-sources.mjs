#!/usr/bin/env node
// Checks that every source URL cited in the rules files still answers. Some agency
// sites refuse scripted requests (403); those are reported, not treated as gone.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(ROOT, "sites.config.json"), "utf8"));
let bad = 0;
for (const p of config.programs) {
  const r = JSON.parse(readFileSync(join(ROOT, p.folder, "rules.json"), "utf8"));
  const urls = [...r.sources.map((s) => s.url), ...(r.next_steps || []).map((s) => s.url).filter(Boolean)];
  for (const url of new Set(urls)) {
    let status;
    for (let attempt = 0; attempt < 2 && status !== 200; attempt += 1) {
      try { status = (await fetch(url, { redirect: "follow", headers: { "user-agent": "Mozilla/5.0 (source link check)" }, signal: AbortSignal.timeout(30000) })).status; } catch (e) { status = `error ${e.cause?.code || e.message}`; }
    }
    const tls = /LEAF_SIGNATURE|CERT/.test(String(status));
    const note = status === 200 ? "OK" : status === 403 ? "refuses scripts (check in a browser)" : tls ? "server sends an incomplete TLS chain" : "CHECK";
    if (note === "CHECK") bad += 1;
    console.log(`${note.padEnd(36)} ${status}  ${p.id}  ${url}`);
  }
}
process.exit(bad ? 1 : 0);
