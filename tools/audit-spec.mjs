#!/usr/bin/env node
// Open Agentic Web MVP Profile 0.3 conformance audit.
// Audits one site folder (--site <dir> [--url <baseUrl>] [--production]) or all sites in sites.config.json.
// Checks manifest, resolved network JSON, sly_data deny-by-default rules, links.json,
// browser runtime files, absence of localhost URLs in production, and live HTTP + CORS (*).
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const RUNTIME_FILES = [
  "runtime/index.js",
  "runtime/engine.js",
  "runtime/action-bridge.js",
  "runtime/sandbox-worker.js",
  "runtime/otari-connect.js",
];

function fail(errors, msg) { errors.push(msg); }

export async function auditSite({ folder, baseUrl = null, production = false, minAgents = 1, extraCorsPaths = [] }) {
  const errors = [];
  const dir = resolve(folder);
  const manifestPath = join(dir, "agent-manifest.json");
  if (!existsSync(manifestPath)) {
    fail(errors, `Missing agent-manifest.json in ${dir}`);
    return errors;
  }
  const manifestRaw = readFileSync(manifestPath, "utf8");
  if (/\{\{[A-Z_]+\}\}/.test(manifestRaw)) fail(errors, `${dir}/agent-manifest.json has unresolved template placeholders`);
  let manifest;
  try { manifest = JSON.parse(manifestRaw); } catch (e) { fail(errors, `Invalid JSON in agent-manifest.json: ${e.message}`); return errors; }

  // 1. Manifest required fields (MVP Profile 0.3 §3.3)
  if (!Array.isArray(manifest.networks) || manifest.networks.length === 0) {
    fail(errors, `agent-manifest.json must declare at least one network`);
    return errors;
  }
  const net = manifest.networks[0];
  for (const key of ["name", "front_man", "hocon"]) {
    if (!net[key] || typeof net[key] !== "string") fail(errors, `manifest.networks[0] missing string "${key}"`);
  }
  if (!manifest.llm_router?.base_url || !manifest.llm_router.base_url.startsWith("https://")) {
    fail(errors, `manifest.llm_router.base_url must be an https:// URL`);
  }
  if (manifest.llm_router?.mock !== false) {
    fail(errors, `manifest.llm_router.mock must be false for real inference`);
  }
  if (!manifest.peer_policy || !["closed", "open"].includes(manifest.peer_policy.mode)) {
    fail(errors, `manifest.peer_policy.mode must be "closed" or "open"`);
  }
  if (!Array.isArray(manifest.allowed_peers)) {
    fail(errors, `manifest.allowed_peers must be an array`);
  }
  if (production) {
    for (const peer of manifest.allowed_peers || []) {
      if (!peer.startsWith("https://") || /localhost|127\.0\.0\.1/.test(peer)) {
        fail(errors, `Production manifest.allowed_peers contains non-HTTPS or localhost peer: ${peer}`);
      }
    }
  }

  // 2. Resolved network JSON (MVP Profile 0.3 §2.1 & §3.3)
  const netFile = resolve(dir, net.hocon);
  if (!existsSync(netFile)) {
    fail(errors, `Declared network file not found: ${net.hocon}`);
  } else {
    const netRaw = readFileSync(netFile, "utf8");
    if (/\{\{[A-Z_]+\}\}/.test(netRaw)) fail(errors, `${net.hocon} has unresolved template placeholders`);
    if (production && /http:\/\/(localhost|127\.0\.0\.1)/.test(netRaw)) {
      fail(errors, `Production ${net.hocon} contains localhost URL`);
    }
    let netJson;
    try { netJson = JSON.parse(netRaw); } catch (e) { fail(errors, `Invalid JSON in ${net.hocon}: ${e.message}`); }
    if (netJson) {
      const agents = Array.isArray(netJson.tools) ? netJson.tools : [];
      if (agents.length < minAgents) fail(errors, `${net.hocon} has ${agents.length} internal agent(s); expected at least ${minAgents}`);
      const front = agents.find((a) => a.name === net.front_man);
      if (!front) fail(errors, `${net.hocon} does not define declared front_man "${net.front_man}"`);
      for (const a of agents) {
        if (!a.name || !a.function?.description) fail(errors, `Agent in ${net.hocon} missing name or function.description`);
        const down = a.allow?.to_downstream?.sly_data;
        const up = a.allow?.to_upstream?.sly_data;
        if (!Array.isArray(down) || !Array.isArray(up)) {
          fail(errors, `Agent "${a.name}" in ${net.hocon} must explicitly declare allow.to_downstream.sly_data and allow.to_upstream.sly_data arrays`);
        } else if (down.length !== 0 || up.length !== 0) {
          fail(errors, `Agent "${a.name}" in ${net.hocon} must keep sly_data deny-by-default ([])`);
        }
      }
    }
  }

  // 3. links.json (MVP Profile 0.3 §3.3)
  const linksPath = join(dir, "links.json");
  if (!existsSync(linksPath)) {
    fail(errors, `Missing links.json in ${dir}`);
  } else {
    try {
      const links = JSON.parse(readFileSync(linksPath, "utf8"));
      if (links.version !== 1 || typeof links.networks !== "object") fail(errors, `links.json must have version: 1 and networks object`);
    } catch (e) { fail(errors, `Invalid JSON in links.json: ${e.message}`); }
  }

  // 4. Browser runtime files (MVP Profile 0.3 §3)
  for (const rf of RUNTIME_FILES) {
    if (!existsSync(join(dir, rf))) fail(errors, `Missing browser runtime file ${rf} in ${dir}`);
  }

  // 5. Production check on index.html (no localhost links)
  const idxPath = join(dir, "index.html");
  if (production && existsSync(idxPath)) {
    const html = readFileSync(idxPath, "utf8");
    if (/http:\/\/(localhost|127\.0\.0\.1)/.test(html)) fail(errors, `Production index.html in ${dir} contains localhost URL`);
  }

  // 6. Live HTTP + CORS (*) check if baseUrl provided
  if (baseUrl) {
    if (production && !baseUrl.startsWith("https://")) fail(errors, `Production baseUrl must use HTTPS: ${baseUrl}`);
    const corePaths = ["/agent-manifest.json", `/${net.hocon.replace(/^\.\//, "")}`, "/links.json"];
    const paths = [...corePaths, ...extraCorsPaths];
    for (const p of paths) {
      const target = `${baseUrl.replace(/\/$/, "")}${p}`;
      const requireCors = corePaths.includes(p) || production;
      try {
        const res = await fetch(target, { signal: AbortSignal.timeout(15000) });
        if (res.status !== 200) fail(errors, `GET ${target} returned HTTP ${res.status}`);
        const acao = res.headers.get("access-control-allow-origin");
        if (requireCors && acao !== "*") fail(errors, `GET ${target} missing Access-Control-Allow-Origin: * (got ${acao})`);
      } catch (e) {
        fail(errors, `GET ${target} failed: ${e.message}`);
      }
    }
  }
  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2);
  const arg = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
  const singleSite = arg("site");
  const singleUrl = arg("url");
  const live = args.includes("--live");
  const production = live || args.includes("--production");

  let totalErrors = 0;
  if (singleSite) {
    const errs = await auditSite({ folder: singleSite, baseUrl: singleUrl, production });
    if (errs.length) {
      for (const e of errs) console.error(`  FAIL  ${e}`);
      process.exit(1);
    }
    console.log(`PASS  MVP Profile 0.3 audit: ${singleSite}`);
    process.exit(0);
  }

  const config = JSON.parse(readFileSync(join(ROOT, "sites.config.json"), "utf8"));
  const urls = config.environments[production ? "production" : "local"];
  const targets = [
    { id: "navigator", folder: join(ROOT, config.navigator.folder), minAgents: 2, extraCorsPaths: ["/programs.json"] },
    ...config.programs.map((p) => ({ id: p.id, folder: join(ROOT, p.folder), minAgents: 1, extraCorsPaths: ["/rules.json"] })),
  ];
  for (const t of targets) {
    const errs = await auditSite({ folder: t.folder, baseUrl: live || args.includes("--check-http") ? urls[t.id] : null, production, minAgents: t.minAgents, extraCorsPaths: t.extraCorsPaths });
    if (errs.length) {
      totalErrors += errs.length;
      console.error(`FAIL  ${t.id}:`);
      for (const e of errs) console.error(`        - ${e}`);
    } else {
      console.log(`PASS  MVP Profile 0.3 audit: ${t.id}${live || args.includes("--check-http") ? ` (${urls[t.id]}, CORS *)` : ""}`);
    }
  }
  process.exit(totalErrors ? 1 : 0);
}
