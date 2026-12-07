#!/usr/bin/env node
// End-to-end test of the cross-site flow in a real browser, on five local origins.
// It fills the navigator form, checks that nothing leaves the tab before a card is
// allowed, allows each card, and records what each program site actually received in
// its bridge frame. A second run skips Lifeline and checks that site is never contacted.
//   npm install            (once, installs Playwright)
//   npx playwright install chromium   (once)
//   node tools/e2e.mjs [--shots <folder>] [--live]   (--live tests the hosted sites in sites.config.json production)
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { chromium } from "playwright";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const config = JSON.parse(readFileSync(join(ROOT, "sites.config.json"), "utf8"));
const LIVE = process.argv.includes("--live");
const urls = config.environments[LIVE ? "production" : "local"];
const i = process.argv.indexOf("--shots");
const SHOTS = resolve(i > 0 ? process.argv[i + 1] : join(ROOT, "screenshots"));
mkdirSync(SHOTS, { recursive: true });
const shot = async (page, name, opts = {}) => { const path = join(SHOTS, name); await (opts.locator || page).screenshot({ path, ...(opts.locator ? {} : { fullPage: !!opts.full }) }); console.log(`  screenshot ${path}`); };
const programOrigins = config.programs.map((p) => new URL(urls[p.id]).origin);
const DEMO = { household_size: "3", pregnant_women: "1", expected_babies: "1", children_under_5: "1", monthly_earned_income: "3300", monthly_housing_cost: "1100", zip: "32726" };
const PRIVATE = ["monthly_housing_cost", "zip", "monthly_dependent_care", "children_under_5", "pregnant_women"];

const server = LIVE ? { kill() {} } : spawn(process.execPath, [join(ROOT, "tools/serve-all.mjs")], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, LIVE ? 0 : 1500));
const browser = await chromium.launch();
let failed = false;
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  // Inside every frame, keep a copy of each message the frame receives, so the test can
  // read what a program's bridge frame got from the navigator.
  // Frames are closed after each call, so each message is reported out as it arrives.
  const received = new Map();
  await ctx.exposeBinding("__e2eRecord", (_source, origin, text) => { if (!received.has(origin)) received.set(origin, []); received.get(origin).push(text); });
  // The bridge talks over a MessagePort, so wrap the port's onmessage setter in every frame.
  await ctx.addInitScript(() => {
    const desc = Object.getOwnPropertyDescriptor(MessagePort.prototype, "onmessage");
    Object.defineProperty(MessagePort.prototype, "onmessage", {
      configurable: true,
      get() { return desc.get.call(this); },
      set(fn) { desc.set.call(this, fn && ((event) => { try { window.__e2eRecord?.(location.origin, JSON.stringify(event.data)); } catch { /* ignore */ } return fn.call(this, event); })); },
    });
  });
  const contacted = [];
  ctx.on("request", (r) => contacted.push(new URL(r.url()).origin));

  console.log("Run 1: allow every card");
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`${urls.navigator}/`);
  await page.waitForSelector("#directory li");
  for (const [name, value] of Object.entries(DEMO)) await page.fill(`#intake [name=${name}]`, value);
  await page.check("#intake [name=pays_heating_or_cooling]");
  await page.locator("#intake button[type=submit]").focus();
  await shot(page, "01b-focus-submit.png", { locator: page.locator(".form-actions") });
  await shot(page, "01-navigator-form.png", { locator: page.locator("#intake") });
  const before = contacted.length;
  await page.click("#intake button[type=submit]");
  await page.waitForSelector("#consent-hhs");
  for (const p of config.programs) await page.waitForSelector(`#consent-${p.id}`);
  await page.waitForTimeout(300);
  assert.ok(!contacted.slice(before).some((o) => programOrigins.includes(o) || o.includes("hhs.gov")), "nothing may be contacted before consent");
  await shot(page, "02-consent-cards.png", { locator: page.locator("#results-section") });
  await page.click("#consent-hhs [data-consent=allow]");
  for (const p of config.programs) await page.click(`#consent-${p.id} [data-consent=allow]`);
  for (const p of config.programs) await page.waitForSelector(`.result[data-program="${p.id}"]`, { timeout: 20000 });
  await page.waitForSelector("text=/poverty guideline/");
  const statuses = Object.fromEntries(await page.$$eval(".result[data-program]", (els) => els.map((e) => [e.dataset.program, e.dataset.status])));
  console.log("  statuses", statuses);
  assert.deepEqual(statuses, { "snap-fl": "likely_eligible", "wic-fl": "likely_eligible", lifeline: "likely_not_eligible", "liheap-fl": "likely_eligible" });
  assert.match(await page.textContent('.result[data-program="snap-fl"]'), /\$81/);
  await page.waitForSelector("text=/of the \\d{4} poverty guideline/", { timeout: 20000 });
  const plan = await page.textContent("#plan");
  console.log("  plan:", plan.replace(/\s+/g, " ").slice(0, 300));
  assert.match(plan, /SNAP/);
  await shot(page, "03-results-and-plan.png", { locator: page.locator("#results-section") });

  // What each program site actually received, read inside its own bridge frame.
  const shareConfig = JSON.parse(readFileSync(join(ROOT, "sites/navigator/programs.json"), "utf8"));
  for (const p of config.programs) {
    const origin = new URL(urls[p.id]).origin;
    const got = received.get(origin) || [];
    const executes = got.filter((t) => t.includes("check_eligibility") && t.includes("household_size")).join("\n");
    assert.ok(executes, `${p.id} frame got no check_eligibility request`);
    if (p.id === "wic-fl") assert.match(executes, /"expected_babies":1[,}]/, "WIC must get exactly the one expected baby");
    const allowed = Object.keys(shareConfig.find((x) => x.id === p.id).share.check_eligibility);
    for (const key of PRIVATE) if (!allowed.includes(key)) assert.ok(!executes.includes(`"${key}"`), `${p.id} received ${key}`);
    console.log(`  ${p.id} bridge frame received: ${executes.match(/"args":\{[^}]*\}/)?.[0] || executes.slice(0, 200)}; private fields absent: ${PRIVATE.filter((k) => !allowed.includes(k)).join(", ") || "(none to check)"}`);
  }

  await page.waitForSelector('#consent-snap-fl-stores');
  await page.click('#consent-snap-fl-stores [data-consent=allow]');
  await page.waitForSelector("#stores-card", { timeout: 30000 });
  console.log("  stores:", (await page.textContent("#stores-card h3")).trim());
  await shot(page, "04-snap-stores-live.png", { locator: page.locator("#slot-snap-fl") });
  await shot(page, "05-navigator-full.png", { full: true });

  // The spec runtime's own consent card, as the assistant shows it before a peer call.
  await page.waitForFunction(() => window.__nsweb?.engine?.onConsent);
  await page.evaluate((peerOrigin) => { window.__nsweb.engine.requestConsent({ peerOrigin, peerLabel: "Florida SNAP screener", requestText: "Is a household of 3 with $3,300 a month likely to qualify? (only the fields the navigator's agent puts in this request are sent)" }); }, new URL(urls["snap-fl"]).host);
  await page.waitForSelector(".ns-consent");
  await shot(page, "06-runtime-peer-consent.png", { locator: page.locator("#assistant") });
  await page.click(".ns-consent [data-d=decline]");
  await page.evaluate(() => { const d = document.querySelector("details.ns-settings"); if (d) d.open = true; });
  await shot(page, "07-byok-otari-settings.png", { locator: page.locator("#assistant") });
  assert.deepEqual(errors, [], "no page errors");

  const prog = await ctx.newPage();
  await prog.goto(`${urls["snap-fl"]}/`);
  await prog.waitForSelector("table");
  await shot(prog, "08-program-site-snap.png", { full: true });
  await prog.goto(`${urls["lifeline"]}/`);
  await prog.waitForSelector("table");
  await shot(prog, "09-program-site-lifeline.png", { full: true });

  console.log("Run 2: skip Lifeline");
  const ctx2 = await browser.newContext({ viewport: { width: 400, height: 860 }, isMobile: true });
  const contacted2 = [];
  ctx2.on("request", (r) => contacted2.push(new URL(r.url()).origin));
  const page2 = await ctx2.newPage();
  await page2.goto(`${urls.navigator}/`);
  await page2.waitForSelector("#directory li");
  for (const [name, value] of Object.entries(DEMO)) await page2.fill(`#intake [name=${name}]`, value);
  await page2.click("#intake button[type=submit]");
  await page2.click("#consent-hhs [data-consent=skip]");
  await page2.click("#consent-lifeline [data-consent=skip]");
  for (const p of config.programs.filter((x) => x.id !== "lifeline")) await page2.click(`#consent-${p.id} [data-consent=allow]`);
  for (const p of config.programs.filter((x) => x.id !== "lifeline")) await page2.waitForSelector(`.result[data-program="${p.id}"]`, { timeout: 20000 });
  await page2.waitForTimeout(500);
  assert.ok(!contacted2.includes(new URL(urls.lifeline).origin), "a skipped site must never be contacted");
  assert.ok(!contacted2.some((o) => o.includes("hhs.gov")), "a skipped HHS lookup must not run");
  console.log("  Lifeline and HHS skipped: no request reached either.");
  await shot(page2, "10-mobile-skip-lifeline.png", { full: true });
  console.log("E2E PASS");
} catch (error) {
  failed = true;
  console.error("E2E FAIL:", error.message);
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
