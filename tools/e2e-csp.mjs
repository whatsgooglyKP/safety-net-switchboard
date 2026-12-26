#!/usr/bin/env node
// Browser regression: serve the production _headers, run the navigator flow with
// labeled HHS/USDA fixtures, and fail on unexpected Content-Security-Policy violations.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installLiveFixtures } from "./live-fixtures.mjs";
import { PAGE_CSP, SNAP_BRIDGE_CSP, WORKER_CSP } from "./headers.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(ROOT, "sites.config.json"), "utf8"));
const urls = config.environments.local;
const DEMO = { household_size: "3", pregnant_women: "1", expected_babies: "1", children_under_5: "1", monthly_earned_income: "3300", monthly_housing_cost: "1100", zip: "32726" };

const server = spawn(process.execPath, [join(ROOT, "tools/serve-all.mjs")], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 800));
const browser = await chromium.launch();
let failed = false;
try {
  const nav = await fetch(`${urls.navigator}/`);
  const snapBridge = await fetch(`${urls["snap-fl"]}/bridge/action-bridge.html`);
  const worker = await fetch(`${urls.navigator}/runtime/sandbox-worker.js`);
  assert.equal(nav.headers.get("content-security-policy"), PAGE_CSP, "navigator page is served with the production CSP");
  assert.equal(snapBridge.headers.get("content-security-policy"), SNAP_BRIDGE_CSP, "SNAP bridge is served with the production bridge CSP");
  assert.equal(worker.headers.get("content-security-policy"), WORKER_CSP, "sandbox worker keeps its strict CSP");
  assert.match(SNAP_BRIDGE_CSP, /https:\/\/services1\.arcgis\.com/, "SNAP bridge CSP allows the USDA retailer host");
  assert.equal(nav.headers.get("access-control-allow-origin"), null);
  const manifest = await fetch(`${urls.navigator}/agent-manifest.json`);
  assert.equal(manifest.headers.get("access-control-allow-origin"), "*", "public agent files keep CORS *");

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await installLiveFixtures(ctx);
  await ctx.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__cspViolations.push({
        directive: event.violatedDirective,
        blocked: event.blockedURI,
        source: event.sourceFile,
      });
    });
  });
  const page = await ctx.newPage();
  await page.goto(`${urls.navigator}/`);
  await page.waitForSelector("#directory li");
  for (const [name, value] of Object.entries(DEMO)) await page.fill(`#intake [name=${name}]`, value);
  await page.check("#intake [name=pays_heating_or_cooling]");
  await page.click("#intake button[type=submit]");
  await page.click("#consent-hhs [data-consent=allow]");
  await page.click("#consent-snap-fl [data-consent=allow]");
  await page.waitForSelector("#hhs-card", { timeout: 20000 });
  await page.waitForSelector('.result[data-program="snap-fl"]', { timeout: 20000 });
  await page.waitForSelector("#consent-snap-fl-stores");
  await page.click('#consent-snap-fl-stores [data-consent=allow]');
  await page.waitForSelector("#stores-card", { timeout: 20000 });
  assert.match(await page.textContent("#stores-card h3"), /29 stores take SNAP in 32726/);

  // These connections must be allowed by the page CSP. A network or CORS failure is
  // fine; a CSP block is not.
  const probes = await page.evaluate(async () => {
    const urls = [
      "https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines/api/2026/us/3",
      "https://api.otari.ai/api/v1",
      "https://otari.ai/",
      "https://openrouter.ai/api/v1",
      "https://sns-snap-fl.onrender.com/agent-manifest.json",
    ];
    const out = [];
    for (const url of urls) {
      try {
        await fetch(url, { credentials: "omit", mode: "cors" });
        out.push({ url, csp: false });
      } catch (error) {
        out.push({ url, csp: /Content Security Policy|CSP/i.test(String(error.message || error)) });
      }
    }
    return out;
  });
  assert.deepEqual(probes.filter((p) => p.csp), [], "page CSP must allow HHS, Otari, OpenRouter and program-site fetches");

  const violations = [];
  for (const frame of page.frames()) {
    const found = await frame.evaluate(() => window.__cspViolations || []).catch(() => []);
    violations.push(...found);
  }
  assert.deepEqual(violations, [], `unexpected CSP violations: ${JSON.stringify(violations)}`);
  console.log("CSP E2E PASS");
} catch (error) {
  failed = true;
  console.error("CSP E2E FAIL:", error.message);
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
