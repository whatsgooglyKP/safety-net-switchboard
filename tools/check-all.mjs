#!/usr/bin/env node
// Runs every conformance check: the spec skill's build check for each site, the unit
// tests, then serves all sites and runs the spec skill's check_partner.mjs on each
// program network (as the navigator calls it) and on each site's own network.
// With --live it skips the local server and checks the hosted sites from sites.config.json.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPTS = join(ROOT, "vendor/agentify-website/scripts");
const config = JSON.parse(readFileSync(join(ROOT, "sites.config.json"), "utf8"));
const LIVE = process.argv.includes("--live");
const urls = config.environments[LIVE ? "production" : "local"];
const sites = [{ id: "navigator", ...config.navigator }, ...config.programs];
const results = [];
const run = (label, argv) => {
  const r = spawnSync(process.execPath, argv, { encoding: "utf8", cwd: ROOT });
  results.push({ label, ok: r.status === 0 });
  process.stdout.write(`\n=== ${label}: ${r.status === 0 ? "PASS" : "FAIL"}\n${r.stdout}${r.stderr}`);
};

for (const s of sites) run(`build_network --check ${s.folder}`, [join(SCRIPTS, "build_network.mjs"), join(ROOT, s.folder, `${s.network}.hocon`), "--manifest", join(ROOT, s.folder, "agent-manifest.json"), "--check"]);
run("node --test tests/*.test.mjs", ["--test", "tests/*.test.mjs"]);
if (LIVE) run("production URLs", [join(ROOT, "tools/check-production-urls.mjs")]);

const server = LIVE ? { kill() {} } : spawn(process.execPath, [join(ROOT, "tools/serve-all.mjs")], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, LIVE ? 0 : 1500));
try {
  for (const p of config.programs) {
    const networkUrl = `${urls[p.id]}/${p.network}`;
    run(`check_partner ${networkUrl} --origin ${urls.navigator}`, [join(SCRIPTS, "check_partner.mjs"), networkUrl, "--origin", urls.navigator]);
  }
  for (const s of sites) {
    const networkUrl = `${urls[s.id]}/${s.network}`;
    run(`check_partner ${networkUrl} (any caller)`, [join(SCRIPTS, "check_partner.mjs"), networkUrl]);
  }
  run(`MVP Profile 0.3 audit (${LIVE ? "live" : "local"} + CORS)`, [join(ROOT, "tools/audit-spec.mjs"), LIVE ? "--live" : "--check-http"]);
} finally { server.kill(); }

console.log("\nSummary:");
for (const r of results) console.log(`  ${r.ok ? "PASS" : "FAIL"}  ${r.label}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
