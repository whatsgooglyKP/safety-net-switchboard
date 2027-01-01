// Official-source rule checks. Default CI replays labeled fixtures captured from
// the real DCF, LIHEAP Clearinghouse and HHS documents. Live URLs stay on
// `npm run verify-rules-live`.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  compareActiveRules,
  loadFixtureSources,
  parseDcfAppendixA1,
  parseHhsPovertyGuidelines,
  parseLiheapPlan,
  verifyFromTexts,
} from "../tools/verify-rules-online.mjs";

const load = (site) => JSON.parse(readFileSync(new URL(`../sites/${site}/rules.json`, import.meta.url)));

test("labeled fixtures parse the official FY 2027 SNAP, LIHEAP and HHS values", () => {
  const texts = loadFixtureSources();
  const dcf = parseDcfAppendixA1(texts.dcfText);
  const plan = parseLiheapPlan(texts.liheapText);
  const fpg = parseHhsPovertyGuidelines(texts.hhsHtml);
  assert.deepEqual(dcf.florida_gross_limit_200.by_size, [2660, 3608, 4554, 5500, 6448, 7394, 8340, 9288]);
  assert.equal(dcf.florida_gross_limit_200.each_additional, 948);
  assert.deepEqual(plan.heating, { minimum: 200, maximum: 900 });
  assert.deepEqual(plan.cooling, { minimum: 200, maximum: 900 });
  assert.equal(plan.crisis_maximum, 2000);
  assert.deepEqual(fpg.by_size, [15960, 21640, 27320, 33000, 38680, 44360, 50040, 55720]);
  assert.equal(fpg.each_additional, 5680);
});

test("active FY 2027 rules match the labeled official fixtures", () => {
  const result = verifyFromTexts(loadFixtureSources());
  assert.equal(result.drift.length, 0, result.drift.map((item) => item.label).join("; "));
  assert.ok(result.findings.length >= 20);
});

test("drift detection fails when a fixture no longer matches rules.json", () => {
  const texts = loadFixtureSources();
  const drifted = {
    ...texts,
    dcfText: texts.dcfText.replace("$2,660", "$2,661"),
  };
  const result = verifyFromTexts(drifted);
  assert.ok(result.drift.length > 0);
  assert.ok(result.drift.some((item) => item.label.includes("200% gross limits")));
  assert.equal(result.dcf.florida_gross_limit_200.by_size[0], 2661);
});

test("drift detection fails when LIHEAP benefit text disagrees with the plan fixture", () => {
  const texts = loadFixtureSources();
  const liheap = load("liheap-fl");
  const period = liheap.periods.find((item) => item.name.includes("FY 2027"));
  period.benefit.text = "Seasonal heating or cooling help from $400 to $1,350.";
  const findings = compareActiveRules({
    snap: load("snap-fl"),
    liheap,
    wic: load("wic-fl"),
    lifeline: load("lifeline"),
    dcf: parseDcfAppendixA1(texts.dcfText),
    plan: parseLiheapPlan(texts.liheapText),
    fpg: parseHhsPovertyGuidelines(texts.hhsHtml),
  });
  assert.ok(findings.some((item) => !item.ok && item.label.includes("heating/cooling")));
});

test("active rule periods have zero open TODOs", () => {
  for (const site of ["snap-fl", "wic-fl", "lifeline", "liheap-fl"]) {
    const rules = load(site);
    const active = rules.periods.find((period) => (!period.effective_from || period.effective_from <= "2026-12-28")
      && (!period.effective_to || "2026-12-28" <= period.effective_to));
    assert.ok(active, `${site} has an active period`);
    assert.deepEqual(active.unverified || [], [], `${site} active period still has unverified items`);
  }
  const snap = load("snap-fl");
  const fy26 = snap.periods.find((period) => period.effective_from === "2025-10-01");
  assert.match(fy26.name, /historical|superseded/i);
  assert.deepEqual(fy26.unverified, []);
});
