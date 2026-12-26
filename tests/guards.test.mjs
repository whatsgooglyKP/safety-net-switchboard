// Regression tests for navigator guards, form validation, result sanitizing,
// production headers and fail-closed screening of bad input.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  allowedPublicUrl, assertScreeningResult, normalizePeerBase, parsePovertyBody,
  safeHref, sameOriginUrl, validateFormValues,
} from "../sites/navigator/js/guards.js";
import { thresholdScreen, validateScreenInput } from "../program-kit/lib/screener-kit.js";
import { screenSnap, findStores } from "../sites/snap-fl/js/program.js";
import { PAGE_CSP, BRIDGE_CSP, WORKER_CSP } from "../tools/headers.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const wic = JSON.parse(readFileSync(join(ROOT, "sites/wic-fl/rules.json"), "utf8"));
const snap = JSON.parse(readFileSync(join(ROOT, "sites/snap-fl/rules.json"), "utf8"));

test("peer URLs must be https, except local loopback http", () => {
  assert.equal(normalizePeerBase("https://sns-wic.onrender.com/agent-manifest.json"), "https://sns-wic.onrender.com");
  assert.equal(normalizePeerBase("http://localhost:8082"), "http://localhost:8082");
  assert.throws(() => normalizePeerBase("http://example.com"), /https/);
  assert.throws(() => normalizePeerBase("javascript:alert(1)"), /https|full URL/);
  assert.throws(() => normalizePeerBase("https://user:pass@sns-wic.onrender.com"), /credentials/);
  assert.throws(() => normalizePeerBase("https://192.168.0.10"), /https|Private/);
});

test("same-origin helper refuses a bridge or network on another host", () => {
  assert.equal(sameOriginUrl("https://sns-wic.onrender.com", "./bridge/action-bridge.html"), "https://sns-wic.onrender.com/bridge/action-bridge.html");
  assert.throws(() => sameOriginUrl("https://sns-wic.onrender.com", "https://evil.example/bridge.html"), /own origin/);
});

test("safeHref allows official https links and drops javascript URLs", () => {
  assert.equal(safeHref("https://www.fns.usda.gov/snap"), "https://www.fns.usda.gov/snap");
  assert.equal(safeHref("javascript:alert(1)"), null);
  assert.equal(safeHref("data:text/html,hi"), null);
  assert.equal(allowedPublicUrl("https://aspe.hhs.gov/x"), true);
});

test("HHS payload must name a usable income for the same household size", () => {
  assert.deepEqual(parsePovertyBody({ data: { income: "27320", year: "2026", household_size: "3" } }, 3), { income: 27320, year: 2026, household_size: 3 });
  assert.throws(() => parsePovertyBody({ data: {} }, 3), /poverty guideline/);
  assert.throws(() => parsePovertyBody({ data: { income: 27320, year: 2026, household_size: 4 } }, 3), /different household size/);
});

test("program results with javascript links or missing fields are rejected", () => {
  const ok = assertScreeningResult({ ok: true, status: "likely_eligible", headline: "Likely eligible", reasons: ["Under the limit."] });
  assert.equal(ok.status, "likely_eligible");
  assert.throws(() => assertScreeningResult({ ok: true, status: "yes", headline: "x", reasons: [] }), /unknown status/);
  assert.throws(() => assertScreeningResult({ ok: true, headline: "x", reasons: "nope" }), /unknown status|no reasons/);
});

test("form validation rejects NaN, negatives and oversized income", () => {
  const good = validateFormValues({ household_size: "3", monthly_earned_income: "3300", monthly_other_income: "", monthly_dependent_care: "", monthly_medical_costs_elderly_disabled: "", monthly_housing_cost: "1100", pregnant_women: "1", expected_babies: "1", new_moms: "0", children_under_5: "1", zip: "32726" });
  assert.equal(good.ok, true);
  assert.equal(good.values.monthly_gross_income, 3300);
  assert.equal(validateFormValues({ household_size: "3", monthly_earned_income: "abc" }).ok, false);
  assert.equal(validateFormValues({ household_size: "3", monthly_housing_cost: "-1" }).ok, false);
  assert.equal(validateFormValues({ household_size: "0" }).ok, false);
  assert.equal(validateFormValues({ household_size: "3", zip: "3272" }).ok, false);
});

test("screeners fail closed on non-numeric income instead of inventing a result", () => {
  assert.equal(validateScreenInput({ household_size: 3, monthly_gross_income: Number.NaN }).ok, false);
  assert.equal(thresholdScreen(wic, { household_size: 3, monthly_gross_income: "3300", pregnant_women: 1, as_of: "2026-12-06" }).ok, false);
  assert.equal(screenSnap(snap, { household_size: 3, monthly_gross_income: undefined, as_of: "2026-12-18" }).ok, false);
});

test("SNAP store lookup rejects a bad USDA payload", async () => {
  await assert.rejects(
    () => findStores({ zip: "32726" }, async () => ({ ok: true, text: async () => JSON.stringify({ error: { message: "nope" } }) })),
    /retailer data/,
  );
});

test("findStores fails closed when USDA returns no feature list", async () => {
  await assert.rejects(
    () => findStores({ zip: "32726" }, async () => ({ ok: true, text: async () => JSON.stringify({ features: null }) })),
    /retailer data/,
  );
});

test("published headers keep CORS * on agent files and a strict worker CSP", () => {
  const nav = readFileSync(join(ROOT, "sites/navigator/_headers"), "utf8");
  const snapHeaders = readFileSync(join(ROOT, "sites/snap-fl/_headers"), "utf8");
  const yaml = readFileSync(join(ROOT, "render.yaml"), "utf8");
  for (const text of [nav, snapHeaders, yaml]) {
    assert.match(text, /Access-Control-Allow-Origin/);
    assert.match(text, /\*/);
    assert.ok(text.includes(WORKER_CSP));
  }
  assert.ok(PAGE_CSP.includes("frame-ancestors 'none'"));
  assert.ok(BRIDGE_CSP.includes("frame-ancestors *"));
  assert.ok(!PAGE_CSP.includes("unsafe-eval"));
});
