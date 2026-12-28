#!/usr/bin/env node
// End-to-end test of the cross-site flow in a real browser, on five local origins.
// It fills the navigator form, checks that nothing leaves the tab before a card is
// allowed, allows each card, and records what each program site actually received in
// its bridge frame. A second run skips Lifeline and checks that site is never contacted.
//   npm install            (once, installs Playwright)
//   npx playwright install chromium   (once)
//   node tools/e2e.mjs [--shots <folder>] [--live]
// Default local runs replay labeled fixtures captured from real HHS and USDA responses,
// and serve each site with the production _headers. --live uses the hosted sites and
// the real endpoints.
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { installLiveFixtures } from "./live-fixtures.mjs";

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

/** Read the agent-activity panel as data: one object per timeline step. */
const readPanel = (page) => page.$$eval("#agent-timeline > li[data-kind]", (items) => items.map((li) => ({
  kind: li.dataset.kind, peer: li.dataset.peer, contacted: li.dataset.contacted === "yes", consent: li.dataset.consent || null, run: li.dataset.run,
  text: li.innerText,
  shared: [...li.querySelectorAll('[data-role="shared"] dt')].map((dt) => dt.textContent.trim()),
  sharedText: li.querySelector('[data-role="shared"]')?.innerText || "",
  withheldText: li.querySelector('[data-role="withheld"]')?.innerText || "",
  answer: li.querySelector(".agent-answer")?.innerText || "",
  duration: li.querySelector(".agent-duration")?.innerText || "",
  raw: li.querySelector("details pre")?.textContent || "",
})));
const LABEL = { household_size: "Household size", monthly_gross_income: "Monthly income before taxes", monthly_earned_income: "Monthly pay from work", has_elderly_or_disabled: "Someone 60+ or disabled", monthly_dependent_care: "Monthly child or dependent care", monthly_medical_costs_elderly_disabled: "Monthly medical costs (60+ or disabled)", monthly_housing_cost: "Monthly rent or mortgage", pays_heating_or_cooling: "Pays own heating or cooling bill", pregnant_women: "Pregnant", expected_babies: "Babies expected", new_moms: "New moms", children_under_5: "Children under 5", current_benefits: "Benefits you get now", zip: "ZIP code" };

const server = LIVE ? { kill() {} } : spawn(process.execPath, [join(ROOT, "tools/serve-all.mjs")], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, LIVE ? 0 : 1500));
const browser = await chromium.launch();
let failed = false;
try {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  if (!LIVE) await installLiveFixtures(ctx);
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
  // Before a run: on a wide screen the agent activity panel sits beside the questionnaire,
  // and its empty state lists the destinations from programs.json.
  {
    const size = page.viewportSize();
    await page.setViewportSize({ width: 1600, height: 1100 });
    await page.evaluate(() => window.scrollTo(0, 0));
    const box = (sel) => page.locator(sel).boundingBox();
    const form = await box("#intake");
    const panel = await box("#agent-panel");
    assert.ok(panel.x >= form.x + form.width, "wide: the panel is to the right of the questionnaire");
    assert.ok(panel.y < form.y + form.height, "wide: the panel starts beside the questionnaire, not below it");
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector("#agent-panel")).position), "sticky", "wide: the panel is sticky");
    const emptyText = await page.locator("#agent-timeline .agent-empty").innerText();
    for (const p of JSON.parse(readFileSync(join(ROOT, "sites/navigator/programs.json"), "utf8"))) {
      assert.ok(emptyText.includes(p.network_url) && emptyText.includes(p.front_man), `empty state lists ${p.id} from programs.json`);
    }
    await shot(page, "13-agent-panel-before-run.png");
    await page.setViewportSize(size);
  }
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
  await page.waitForSelector("#hhs-card", { timeout: 20000 });
  const statuses = Object.fromEntries(await page.$$eval(".result[data-program]", (els) => els.map((e) => [e.dataset.program, e.dataset.status])));
  console.log("  statuses", statuses);
  assert.deepEqual(statuses, { "snap-fl": "likely_eligible", "wic-fl": "likely_eligible", lifeline: "likely_not_eligible", "liheap-fl": "likely_eligible" });
  assert.match(await page.textContent('.result[data-program="snap-fl"]'), /\$181/);
  assert.match(await page.textContent("#hhs-card h3"), /of the \d{4} poverty guideline/);
  if (!LIVE) assert.match(await page.textContent("#hhs-card"), /27,?320/, "fixture HHS card uses the captured 2026 size-3 guideline");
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
  if (!LIVE) assert.match(await page.textContent("#stores-card h3"), /29 stores take SNAP in 32726/, "fixture store card uses the captured ZIP 32726 count");
  await shot(page, "04-snap-stores-live.png", { locator: page.locator("#slot-snap-fl") });

  // The agent activity panel must show real calls: every allowed peer, with its origin,
  // network and agent, the fields shared and withheld, timing and the answer returned.
  await page.waitForFunction(() => [...document.querySelectorAll("#agent-timeline li[data-kind=call]")].every((li) => !li.classList.contains("is-running")));
  const steps = await readPanel(page);
  assert.equal(steps[0].kind, "plan", "the first step is the navigator plan");
  assert.match(steps[0].text, new RegExp(config.navigator.front_man), "the plan names the navigator front agent");
  for (const p of config.programs) {
    const origin = new URL(urls[p.id]).origin;
    const consent = steps.find((x) => x.kind === "consent" && x.peer === p.id);
    assert.ok(consent && consent.consent === "allowed", `panel lists the allowed consent for ${p.id}`);
    const call = steps.find((x) => x.kind === "call" && x.peer === p.id);
    assert.ok(call && call.contacted, `panel lists the call to ${p.id}`);
    assert.ok(call.text.includes(origin), `${p.id} call shows the peer origin ${origin}`);
    assert.ok(call.text.includes(p.network), `${p.id} call shows the network ${p.network}`);
    assert.ok(call.text.includes(p.front_man), `${p.id} call shows the agent ${p.front_man}`);
    assert.match(call.text, /check_eligibility/, `${p.id} call shows the action`);
    assert.match(call.duration, /took \d/, `${p.id} call shows timing`);
    assert.ok(call.answer.length > 10, `${p.id} call shows the answer`);
    assert.ok(call.raw.includes('"args"') && call.raw.includes('"ok": true'), `${p.id} raw JSON holds the real request and response`);
    assert.ok(call.text.includes("sly_data: deny-by-default"), `${p.id} call shows sly_data deny-by-default boundary`);
    const disc = steps.find((x) => x.kind === "discover" && x.peer === p.id);
    assert.ok(disc && disc.contacted && disc.text.includes("agent-manifest.json"), `panel lists manifest discovery for ${p.id}`);
    // Every displayed result card has a direct official source link outside <details>.
    const directLink = await page.locator(`.result[data-program="${p.id}"] > p.estimate a[href^="https://"], .result[data-program="${p.id}"] > p a[href^="https://"]`).first().getAttribute("href");
    assert.ok(directLink && directLink.startsWith("https://"), `${p.id} result card links directly to verified official source`);
    // The panel's answer is the same status the result card shows.
    const cardStatus = await page.getAttribute(`.result[data-program="${p.id}"]`, "data-status");
    const wording = { likely_eligible: "Likely eligible", likely_not_eligible: "Likely not eligible" }[cardStatus];
    if (wording) assert.ok(call.answer.includes(wording), `${p.id} panel answer matches the card (${cardStatus})`);
    // Nothing the program did not receive may appear as shared.
    const allowedKeys = Object.keys(shareConfig.find((x) => x.id === p.id).share.check_eligibility);
    const sharedLabels = call.shared;
    for (const key of Object.keys(LABEL)) {
      if (!allowedKeys.includes(key)) assert.ok(!sharedLabels.includes(LABEL[key]), `${p.id}: ${LABEL[key]} must not be listed as shared`);
    }
    if (!allowedKeys.includes("zip")) { assert.ok(!call.sharedText.includes("32726"), `${p.id}: ZIP value shown as shared`); assert.ok(!call.raw.includes("32726"), `${p.id}: ZIP value in the raw request`); }
    if (!allowedKeys.includes("monthly_housing_cost")) assert.ok(!/1,?100/.test(call.sharedText) && !call.raw.includes('"monthly_housing_cost"'), `${p.id}: rent shown as shared`);
    if (!allowedKeys.includes("pregnant_women")) assert.ok(!call.raw.includes('"pregnant_women"') && !call.raw.includes('"children_under_5"'), `${p.id}: household members shown as shared`);
    assert.ok(/withheld/i.test(call.withheldText), `${p.id} lists withheld fields`);
    // A withheld field is named, with no value next to it.
    assert.ok(!call.withheldText.includes("32726"), `${p.id}: a withheld value leaked into the withheld list`);
  }
  assert.ok(steps.find((x) => x.peer === "hhs" && x.kind === "call")?.answer.includes("poverty guideline"), "HHS call shows its answer");
  const stores = steps.find((x) => x.kind === "call" && x.peer === "snap-fl-stores");
  assert.ok(stores && stores.text.includes("find_snap_stores") && stores.text.includes("USDA") && stores.answer.includes("32726"), "USDA store lookup is listed with its real answer");
  assert.deepEqual(stores.shared, ["ZIP code", "How many stores"], "the store lookup shares only the ZIP code and a count");
  // Collapsible raw JSON, and the optional toggle for the demo video.
  const rawOne = page.locator('#agent-timeline li[data-peer="snap-fl"][data-kind=call] details').first();
  await rawOne.locator("summary").click();
  assert.ok(await rawOne.evaluate((d) => d.open), "raw JSON opens");
  await rawOne.locator("summary").click();
  console.log(`  agent panel: ${steps.length} steps; every allowed peer listed with origin, network, agent, shared/withheld, timing, answer`);
  // Demo-sized screenshots: the viewport, scrolled so the SNAP call (shared / withheld /
  // answer) is at the top of the sticky panel, and on a phone the top of the panel.
  // Wide: the panel is a right-hand column from the top, beside the questionnaire; its own
  // scroll area shows the SNAP call. Hiding it lets the left column expand.
  const wideSize = page.viewportSize();
  await page.setViewportSize({ width: 1600, height: 1100 });
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    const panel = document.querySelector("#agent-panel");
    const target = document.querySelector('#agent-timeline > li[data-peer="snap-fl"][data-kind="call"]');
    panel.scrollTop += target.getBoundingClientRect().top - panel.getBoundingClientRect().top - 8;
  });
  {
    const form = await page.locator("#intake").boundingBox();
    const panel = await page.locator("#agent-panel").boundingBox();
    assert.ok(panel.x >= form.x + form.width && panel.y < form.y + form.height, "wide, after the run: the panel is still beside the questionnaire");
    const leftBefore = (await page.locator(".page-main").boundingBox()).width;
    await page.click("#agent-panel-toggle");
    assert.ok(await page.locator("#agent-panel").isHidden(), "the toggle hides the panel");
    const leftHidden = (await page.locator(".page-main").boundingBox()).width;
    assert.ok(leftHidden > leftBefore + 200, `hiding the panel expands the left column (${Math.round(leftBefore)} -> ${Math.round(leftHidden)})`);
    await page.click("#agent-panel-toggle");
    assert.ok(await page.locator("#agent-panel").isVisible(), "the toggle shows the panel again");
    await page.evaluate(() => {
      const panel = document.querySelector("#agent-panel");
      const target = document.querySelector('#agent-timeline > li[data-peer="snap-fl"][data-kind="call"]');
      panel.scrollTop += target.getBoundingClientRect().top - panel.getBoundingClientRect().top - 8;
    });
  }
  await shot(page, "11-agent-panel-wide.png");
  // External Open Agentic Web peer inspection & consent-gated call.
  await page.fill("#interop-url", urls["wic-fl"]);
  await page.click('#interop-form button[type="submit"]');
  await page.waitForSelector('.interop-card[data-interop-origin]');
  const interopText = await page.locator("#interop-result").innerText();
  assert.ok(interopText.includes("fl_wic_screener") && interopText.includes("sly_data: deny-by-default"), "peer inspector shows discovered network and sly_data policy");
  await page.click('[data-interop-call="get_program_rules"]');
  await page.waitForSelector('.interop-call-result[data-interop-action="get_program_rules"]', { timeout: 15000 });
  await page.check("#intake [name=current_benefits][value=medicaid]");
  await page.check("#intake [name=current_benefits][value=ssi]");
  await page.check("#intake [name=current_benefits][value=public_housing]");
  await page.click('[data-interop-call="check_eligibility"]');
  await page.waitForSelector('[data-interop-consent="check_eligibility"]');
  const interopConsent = await page.locator('[data-interop-consent="check_eligibility"]').innerText();
  assert.match(interopConsent, /current_benefits\s+medicaid\b/i, "WIC inspector consent lists Medicaid");
  assert.ok(!/\bssi\b/i.test(interopConsent) && !/public_housing/i.test(interopConsent), "WIC inspector consent must not offer SSI or public housing");
  await page.click('[data-interop-consent="check_eligibility"] button.primary');
  await page.waitForSelector('.interop-call-result[data-interop-action="check_eligibility"]', { timeout: 15000 });
  const wicInterop = (received.get(new URL(urls["wic-fl"]).origin) || []).filter((t) => t.includes("check_eligibility") && t.includes("current_benefits")).join("\n");
  assert.match(wicInterop, /"current_benefits":\["medicaid"\]/, "WIC inspector call sends only Medicaid from current benefits");
  assert.ok(!wicInterop.includes('"ssi"') && !wicInterop.includes("public_housing"), "WIC inspector call must not send SSI or public housing");
  const afterInterop = await readPanel(page);
  const extOrigin = new URL(urls["wic-fl"]).origin;
  assert.ok(afterInterop.some((x) => x.kind === "discover" && x.peer === `ext:${extOrigin}`), "panel logs external peer manifest discovery");
  assert.ok(afterInterop.some((x) => x.kind === "call" && x.peer === `ext:${extOrigin}` && x.text.includes("get_program_rules")), "panel logs consent-gated external peer call");
  assert.ok(afterInterop.some((x) => x.kind === "call" && x.peer === `ext:${extOrigin}` && x.text.includes("check_eligibility")), "panel logs consent-gated inspector check_eligibility");
  await page.locator("#interop-section").scrollIntoViewIfNeeded();
  await shot(page, "14-external-peer-interop.png");
  await page.setViewportSize(wideSize);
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
  if (!LIVE) await installLiveFixtures(ctx2);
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
  await page2.waitForFunction(() => [...document.querySelectorAll("#agent-timeline li[data-kind=call]")].every((li) => !li.classList.contains("is-running")));
  const steps2 = await readPanel(page2);
  const lifelineSteps = steps2.filter((x) => x.peer === "lifeline");
  assert.deepEqual(lifelineSteps.map((x) => [x.kind, x.consent, x.contacted]), [["consent", "skipped", false]], "the skipped peer appears only as a skipped consent, never as a call");
  assert.ok(!steps2.some((x) => x.peer === "hhs" && x.kind === "call"), "a skipped HHS lookup has no call in the panel");
  assert.equal(steps2.find((x) => x.peer === "hhs").consent, "skipped");
  for (const p of config.programs.filter((x) => x.id !== "lifeline")) {
    assert.ok(steps2.some((x) => x.peer === p.id && x.kind === "call" && x.contacted), `panel lists the allowed peer ${p.id}`);
  }
  assert.equal(steps2.filter((x) => x.kind === "call").length, 3, "exactly the three allowed program calls are listed");
  assert.ok(!contacted2.includes(new URL(urls.lifeline).origin), "a skipped site must never be contacted");
  assert.ok(!contacted2.some((o) => o.includes("hhs.gov")), "a skipped HHS lookup must not run");
  console.log("  Lifeline and HHS skipped: no request reached either.");
  await shot(page2, "10-mobile-skip-lifeline.png", { full: true });
  {
    const results = await page2.locator("#results-section").boundingBox();
    const panel = await page2.locator("#agent-panel").boundingBox();
    assert.ok(panel.y >= results.y + results.height - 1, "phone: the panel stacks under the results");
    assert.equal(await page2.evaluate(() => getComputedStyle(document.querySelector("#agent-panel")).position), "static", "phone: the panel is not sticky");
  }
  // On the phone, start at the skipped consents so the shot shows "not contacted" next to the calls.
  await page2.evaluate(() => { const first = document.querySelector('#agent-timeline > li[data-consent="skipped"]'); window.scrollTo(0, first.getBoundingClientRect().top + window.scrollY - 8); });
  await shot(page2, "12-agent-panel-mobile.png");
  if (!LIVE) {
    console.log("Run 3: fixture error path for HHS and USDA");
    const ctx3 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await installLiveFixtures(ctx3, { failHhs: true, failUsda: true });
    const page3 = await ctx3.newPage();
    await page3.goto(`${urls.navigator}/`);
    await page3.waitForSelector("#directory li");
    for (const [name, value] of Object.entries(DEMO)) await page3.fill(`#intake [name=${name}]`, value);
    await page3.click("#intake button[type=submit]");
    await page3.click("#consent-hhs [data-consent=allow]");
    await page3.click("#consent-snap-fl [data-consent=allow]");
    await page3.waitForSelector("#hhs-card, #cards .slot:first-child .card.error", { timeout: 20000 });
    assert.equal(await page3.locator("#hhs-card").count(), 0, "a refused HHS fixture must not draw a guideline card");
    assert.match(await page3.locator("#cards .slot:first-child").innerText(), /Could not read the HHS guideline/);
    await page3.waitForSelector('.result[data-program="snap-fl"]', { timeout: 20000 });
    await page3.waitForSelector("#consent-snap-fl-stores");
    await page3.click('#consent-snap-fl-stores [data-consent=allow]');
    await page3.waitForSelector("#slot-snap-fl .card.error", { timeout: 20000 });
    assert.equal(await page3.locator("#stores-card").count(), 0, "a refused USDA fixture must not draw a store card");
    assert.match(await page3.locator("#slot-snap-fl .card.error").innerText(), /Could not look up stores/);
    console.log("  error path: HHS and USDA refusals stay on their own cards.");
  }
  console.log("Run 4: clear during an in-flight check");
  const ctx4 = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  if (!LIVE) await installLiveFixtures(ctx4);
  const page4 = await ctx4.newPage();
  await page4.goto(`${urls.navigator}/`);
  await page4.waitForSelector("#directory li");
  for (const [name, value] of Object.entries(DEMO)) await page4.fill(`#intake [name=${name}]`, value);
  await page4.click("#intake button[type=submit]");
  await page4.waitForSelector("#consent-hhs");
  await page4.click("#consent-hhs [data-consent=allow]");
  await page4.click("#consent-snap-fl [data-consent=allow]");
  await page4.click("#clear");
  await page4.waitForTimeout(2500);
  assert.equal(await page4.locator("#results-section").isHidden(), true, "clear hides the results section");
  assert.equal((await page4.locator("#plan").innerText()).trim(), "", "a cleared check must not rewrite the plan");
  assert.equal(await page4.locator(".result").count(), 0, "a cleared check must not restore result cards");
  assert.equal(await page4.inputValue("#intake [name=household_size]"), "", "clear resets the form");
  const timelineAfterClear = await page4.locator("#agent-timeline").innerText();
  assert.ok(!/check_eligibility/.test(timelineAfterClear), "a cleared check must not restore the activity panel");
  console.log("  clear during a run left the form, plan and activity panel empty.");
  console.log("E2E PASS");
} catch (error) {
  failed = true;
  console.error("E2E FAIL:", error.message);
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
