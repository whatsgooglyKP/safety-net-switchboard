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
import { interopCheckArgs, programForBase } from "../sites/navigator/js/peer-inspector.js";
import { thresholdScreen, validateScreenInput } from "../program-kit/lib/screener-kit.js";
import { screenSnap, findStores } from "../sites/snap-fl/js/program.js";
import { PAGE_CSP, BRIDGE_CSP, SNAP_BRIDGE_CSP, WORKER_CSP } from "../tools/headers.mjs";
import { readFileSync as readFixture } from "node:fs";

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

test("peer inspector check_eligibility uses the form and the program share policy", () => {
  const programs = JSON.parse(readFileSync(join(ROOT, "sites/navigator/programs.json"), "utf8"));
  const wic = programs.find((p) => p.id === "wic-fl");
  const context = {
    household_size: 3, monthly_gross_income: 3300, expected_babies: 1, pregnant_women: 1,
    new_moms: 0, children_under_5: 1, current_benefits: ["medicaid", "ssi", "public_housing"], zip: "32726",
  };
  const accepted = ["household_size", "expected_babies", "monthly_gross_income", "pregnant_women", "new_moms", "children_under_5", "current_benefits", "as_of"];
  assert.equal(programForBase(programs, wic.base_url)?.id, "wic-fl");
  const sent = interopCheckArgs(context, accepted, wic);
  assert.deepEqual(sent.current_benefits, ["medicaid"]);
  assert.equal(sent.zip, undefined);
  assert.equal(sent.monthly_gross_income, 3300);
  const unknown = interopCheckArgs(context, accepted, null);
  assert.deepEqual(unknown.current_benefits, ["medicaid", "ssi", "public_housing"]);
  assert.equal(unknown.zip, undefined);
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
  assert.ok(!BRIDGE_CSP.includes("arcgis.com"), "non-SNAP bridges stay connect-src self");
  assert.ok(SNAP_BRIDGE_CSP.includes("https://services1.arcgis.com"), "SNAP bridge CSP must allow USDA retailer data");
  assert.ok(!PAGE_CSP.includes("unsafe-eval"));
});

test("browser fixtures are labeled captures of real HHS and USDA bodies", () => {
  for (const name of ["hhs-2026-us-3.json", "hhs-2025-us-3.json", "usda-32726-count.json", "usda-32726-rows.json"]) {
    const fixture = JSON.parse(readFixture(join(ROOT, "tests/fixtures", name), "utf8"));
    assert.equal(fixture.fixture, true);
    assert.match(fixture.label, /TEST FIXTURE/);
    assert.equal(fixture.http_status, 200);
    assert.ok(fixture.source_url.startsWith("https://"));
    assert.ok(fixture.body);
  }
  const hhs = JSON.parse(readFixture(join(ROOT, "tests/fixtures/hhs-2026-us-3.json"), "utf8"));
  assert.equal(hhs.body.data.income, "27320");
  assert.equal(hhs.body.data.household_size, "3");
  const count = JSON.parse(readFixture(join(ROOT, "tests/fixtures/usda-32726-count.json"), "utf8"));
  assert.equal(count.body.count, 29);
});
