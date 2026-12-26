#!/usr/bin/env node
// Fails when committed manifests, networks or the navigator directory still point
// at local URLs. Production files must use the onrender.com addresses.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(ROOT, "sites.config.json"), "utf8"));
const prod = config.environments.production;
const files = [
  join(ROOT, "sites/navigator/programs.json"),
  join(ROOT, "sites/navigator/agent-manifest.json"),
  join(ROOT, "sites/navigator/safety_net_navigator.network.json"),
  join(ROOT, "sites/navigator/safety_net_navigator.hocon"),
  ...config.programs.flatMap((p) => [
    join(ROOT, p.folder, "agent-manifest.json"),
    join(ROOT, p.folder, `${p.network}.network.json`),
    join(ROOT, p.folder, `${p.network}.hocon`),
  ]),
];

let bad = 0;
for (const file of files) {
  const text = readFileSync(file, "utf8");
  if (/https?:\/\/(localhost|127\.0\.0\.1)/.test(text)) {
    console.error(`FAIL  ${file} contains a local URL`);
    bad += 1;
  }
}
const programs = JSON.parse(readFileSync(join(ROOT, "sites/navigator/programs.json"), "utf8"));
for (const p of programs) {
  if (p.base_url !== prod[p.id]) {
    console.error(`FAIL  programs.json ${p.id} base_url is ${p.base_url}, expected ${prod[p.id]}`);
    bad += 1;
  }
}
const manifest = JSON.parse(readFileSync(join(ROOT, "sites/navigator/agent-manifest.json"), "utf8"));
for (const origin of Object.values(prod).filter((u) => u !== prod.navigator)) {
  if (!manifest.allowed_peers.includes(origin)) {
    console.error(`FAIL  navigator manifest missing allowed peer ${origin}`);
    bad += 1;
  }
}
if (bad) process.exit(1);
console.log("PASS  committed manifests and network files use production URLs");
