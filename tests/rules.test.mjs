// Rules and math tests. Expected values are worked out by hand from the cited tables
// (see RULES.md), so a mistyped number or a formula change fails here.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { screenSnap, snapMath } from "../sites/snap-fl/js/program.js";
import { thresholdScreen, selectPeriod, bySize, filterFields } from "../program-kit/lib/screener-kit.js";

const load = (site) => JSON.parse(readFileSync(new URL(`../sites/${site}/rules.json`, import.meta.url)));
const snap = load("snap-fl"), wic = load("wic-fl"), lifeline = load("lifeline"), liheap = load("liheap-fl");
const demo = { household_size: 3, monthly_gross_income: 3300, monthly_earned_income: 3300, monthly_housing_cost: 1100, pays_heating_or_cooling: true };

test("SNAP FY2027 demo household: $181 estimate with verified $445 DCF SUA", () => {
  const r = screenSnap(snap, { ...demo, as_of: "2026-12-18" });
  assert.equal(r.status, "likely_eligible");
  assert.equal(r.rules_period.name, "FY 2027");
  // 3300 - 660 - 217 = 2423; shelter (1100 + 445) - 1211.5 = 333.5; net = 2089.5; 30% = 626.85 -> 627; 808 - 627 = 181
  assert.equal(r.estimate.monthly_amount, 181);
  assert.equal(r.numbers.utility_allowance, 445);
  assert.equal(r.numbers.florida_gross_limit_monthly, 4554);
  assert.deepEqual(r.unverified, []);
  assert.equal(r.unofficial, true);
});

test("SNAP FY2026 same household uses the FY2026 SUA ($430): $150", () => {
  const r = screenSnap(snap, { ...demo, as_of: "2026-06-01" });
  // 3300 - 660 - 209 = 2431; shelter 1530 - 1215.5 = 314.5; net 2116.5; 30% = 634.95 -> 635; 785 - 635 = 150
  assert.equal(r.estimate.monthly_amount, 150);
  assert.equal(r.status, "likely_eligible");
});

test("SNAP: over Florida's 200% limit", () => {
  const r = screenSnap(snap, { household_size: 1, monthly_gross_income: 3000, as_of: "2026-12-06" });
  assert.equal(r.status, "likely_not_eligible");
});

test("SNAP: one person gets the $25 FY2027 minimum when the formula goes below it", () => {
  const r = screenSnap(snap, { household_size: 1, monthly_gross_income: 2000, monthly_earned_income: 2000, as_of: "2026-12-06" });
  assert.equal(r.status, "likely_eligible");
  assert.equal(r.estimate.monthly_amount, 25);
});

test("SNAP: elderly household over 200% is checked on net income only", () => {
  // adjusted 2800 - 217 - 565 = 2018; excess shelter 1200 - 1009 = 191 (no cap); net 1827 > 1330
  const r = screenSnap(snap, { household_size: 1, monthly_gross_income: 2800, has_elderly_or_disabled: true, monthly_medical_costs_elderly_disabled: 600, monthly_housing_cost: 1200, as_of: "2026-12-06" });
  assert.equal(Math.round(snapMath(snap, selectPeriod(snap, "2026-12-06"), { household_size: 1, monthly_gross_income: 2800, has_elderly_or_disabled: true, monthly_medical_costs_elderly_disabled: 600, monthly_housing_cost: 1200 }).steps.net_income), 1827);
  assert.equal(r.status, "likely_not_eligible");
});

test("SNAP fails closed outside every rules period", () => {
  const r = screenSnap(snap, { household_size: 2, monthly_gross_income: 100, as_of: "2027-10-01" });
  assert.equal(r.ok, false);
});

test("WIC counts the unborn baby and checks who it is for", () => {
  const yes = thresholdScreen(wic, { household_size: 3, expected_babies: 1, pregnant_women: 1, monthly_gross_income: 3300, as_of: "2026-12-06" });
  assert.equal(yes.status, "likely_eligible");
  assert.equal(yes.numbers.household_size_counted, 4);
  assert.equal(yes.numbers.income_limit_monthly, 5088);
  const none = thresholdScreen(wic, { household_size: 2, monthly_gross_income: 1000, as_of: "2026-12-06" });
  assert.equal(none.status, "likely_not_eligible");
  const medicaid = thresholdScreen(wic, { household_size: 2, children_under_5: 1, monthly_gross_income: 9000, current_benefits: ["medicaid"], as_of: "2026-12-06" });
  assert.equal(medicaid.status, "likely_eligible");
  assert.equal(thresholdScreen(wic, { household_size: 2, children_under_5: 1, monthly_gross_income: 1000, as_of: "2027-07-01" }).ok, false);
});

test("Lifeline: 135% annual limit, or SNAP", () => {
  const no = thresholdScreen(lifeline, { household_size: 3, monthly_gross_income: 3300 });
  assert.equal(no.status, "likely_not_eligible");
  assert.equal(no.numbers.income_limit_annual, 36882);
  assert.equal(thresholdScreen(lifeline, { household_size: 3, monthly_gross_income: 3300, current_benefits: ["snap"] }).status, "likely_eligible");
  assert.equal(bySize(selectPeriod(lifeline, "2026-12-06").income_limit_annual, 9), 82890);
  assert.equal(no.estimate, null);
  assert.equal(thresholdScreen(lifeline, { household_size: 3, monthly_gross_income: 3000 }).estimate.monthly_amount, 9.25);
  const p26 = selectPeriod(lifeline, "2026-12-18");
  assert.equal(p26.effective_from, "2026-02-25");
  assert.deepEqual(p26.unverified, []);
});

test("LIHEAP: pays own bill, FY 2027 60% SMI including 9+ person households (45 CFR 96.85)", () => {
  const ok = thresholdScreen(liheap, { household_size: 3, monthly_gross_income: 3300, pays_heating_or_cooling: true, as_of: "2026-12-18" });
  assert.equal(ok.status, "likely_eligible");
  assert.equal(ok.numbers.income_limit_annual, 54493);
  assert.deepEqual(ok.unverified, []);
  assert.equal(thresholdScreen(liheap, { household_size: 3, monthly_gross_income: 3300, pays_heating_or_cooling: false, as_of: "2026-12-18" }).status, "likely_not_eligible");
  const size9 = thresholdScreen(liheap, { household_size: 9, monthly_gross_income: 3300, pays_heating_or_cooling: true, as_of: "2026-12-18" });
  assert.equal(size9.status, "likely_eligible");
  assert.equal(size9.numbers.income_limit_annual, 91470);
  const size13 = thresholdScreen(liheap, { household_size: 13, monthly_gross_income: 3300, pays_heating_or_cooling: true, as_of: "2026-12-18" });
  assert.equal(size13.status, "likely_eligible");
  assert.equal(size13.numbers.income_limit_annual, 97309 + 1946);
  assert.match(liheap.periods.find((p) => p.name.includes("FY 2027")).benefit.text, /\$200 to \$900/);
  assert.doesNotMatch(liheap.screen.too_large_reason, /stops at 8 people/);
  const size9fy26 = thresholdScreen(liheap, { household_size: 9, monthly_gross_income: 3300, pays_heating_or_cooling: true, as_of: "2026-06-01" });
  assert.equal(size9fy26.numbers.income_limit_annual, 87190);
  assert.equal(thresholdScreen(liheap, { household_size: 3, monthly_gross_income: 4600, pays_heating_or_cooling: true, as_of: "2026-12-18" }).status, "likely_not_eligible");
});

test("Limit tables match the 2026 HHS poverty guidelines ($15,960 + $5,680 per person)", () => {
  const fpg = (n) => 15960 + (n - 1) * 5680;
  const up = (x) => Math.ceil(Math.round(x * 100) / 100);
  const w = selectPeriod(wic, "2026-12-06"), l = selectPeriod(lifeline, "2026-12-06"), s = selectPeriod(snap, "2026-12-06");
  for (let n = 1; n <= 8; n += 1) {
    assert.equal(bySize(w.income_limit_annual, n), up(fpg(n) * 1.85), `WIC annual ${n}`);
    assert.equal(bySize(w.income_limit, n), Math.ceil(up(fpg(n) * 1.85) / 12), `WIC monthly ${n}`);
    assert.equal(bySize(l.income_limit_annual, n), up(fpg(n) * 1.35), `Lifeline ${n}`);
    assert.equal(bySize(s.net_limit_100, n), Math.ceil(fpg(n) / 12), `SNAP FY27 net ${n}`);
    assert.equal(bySize(s.florida_gross_limit_200, n), 2 * bySize(s.net_limit_100, n), `FL 200% ${n}`);
  }
});

test("filterFields is deny-by-default and filters list values", () => {
  const ctx = { household_size: 3, zip: "32726", current_benefits: ["snap", "medicaid", "ssi"] };
  assert.deepEqual(filterFields(ctx, { household_size: true, current_benefits: ["snap", "tanf"] }), { household_size: 3, current_benefits: ["snap"] });
  assert.deepEqual(filterFields(ctx, {}), {});
});
