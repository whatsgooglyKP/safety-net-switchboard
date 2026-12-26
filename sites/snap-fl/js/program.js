// Florida SNAP screening: the federal formula (7 CFR 273.9 and 273.10) with Florida's
// 200% gross limit, plus a live lookup of SNAP stores from USDA's retailer data.
// Every number comes from rules.json. This file only does the arithmetic.
import { selectPeriod, bySize, money, makeResult, noPeriod, refuse, todayIso, schemaFor, validateScreenInput } from "./screener-kit.js";

const ACCEPTS = [
  "household_size", "monthly_gross_income", "monthly_earned_income", "has_elderly_or_disabled",
  "monthly_dependent_care", "monthly_medical_costs_elderly_disabled", "monthly_housing_cost",
  "pays_heating_or_cooling", "as_of",
];
const REQUIRED = ["household_size", "monthly_gross_income"];

const RETAILERS = "https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/snap_retailer_location_data/FeatureServer/0/query";

/** Work out net income and the benefit estimate, step by step, for the result card. */
export function snapMath(rules, period, input) {
  const f = rules.formula;
  const size = input.household_size;
  const gross = input.monthly_gross_income;
  const earned = Math.min(input.monthly_earned_income ?? 0, gross);
  const elderly = input.has_elderly_or_disabled === true;
  const standard = bySize(period.standard_deduction, size);
  const earnedDeduction = earned * f.earned_income_deduction_rate;
  const medical = elderly ? Math.max(0, (input.monthly_medical_costs_elderly_disabled ?? 0) - f.medical_deduction_threshold) : 0;
  const care = input.monthly_dependent_care ?? 0;
  const adjusted = Math.max(0, gross - earnedDeduction - standard - care - medical);
  let utility = 0;
  const unverified = [];
  if (input.pays_heating_or_cooling) {
    if (period.florida_sua) utility = period.florida_sua.heating_cooling;
    else unverified.push("The estimate leaves out Florida's utility allowance for this period, because it is not verified yet, so the real benefit may be higher.");
  }
  const shelter = (input.monthly_housing_cost ?? 0) + utility;
  let excessShelter = Math.max(0, shelter - adjusted * f.shelter_share_of_income);
  if (!elderly) excessShelter = Math.min(excessShelter, period.excess_shelter_cap);
  const net = Math.max(0, adjusted - excessShelter);
  const maxAllotment = bySize(period.max_allotment, size);
  let benefit = maxAllotment - Math.ceil(net * f.benefit_reduction_rate);
  if (size <= 2 && benefit < period.min_benefit_1_2_people) benefit = period.min_benefit_1_2_people;
  benefit = Math.max(0, benefit);
  return {
    steps: { gross, earned_income_deduction: earnedDeduction, standard_deduction: standard, dependent_care: care, medical_deduction: medical, adjusted_income: adjusted, utility_allowance: utility, shelter_costs: shelter, excess_shelter_deduction: excessShelter, net_income: net, max_allotment: maxAllotment },
    benefit,
    unverified,
  };
}

/** Screen one household against the period's rules. */
export function screenSnap(rules, input) {
  const invalid = validateScreenInput(input);
  if (invalid) return invalid;
  const asOf = input.as_of || todayIso();
  const period = selectPeriod(rules, asOf);
  if (!period) return noPeriod(rules, asOf);
  const size = input.household_size;
  if (period.max_household_size && size > period.max_household_size) {
    return refuse(`This screener covers households of up to ${period.max_household_size}. Ask DCF directly.`, "household_size");
  }
  const gross = input.monthly_gross_income;
  const elderly = input.has_elderly_or_disabled === true;
  const flLimit = bySize(period.florida_gross_limit_200, size);
  const netLimit = bySize(period.net_limit_100, size);
  const math = snapMath(rules, period, input);
  const numbers = { household_size: size, monthly_gross_income: gross, florida_gross_limit_monthly: flLimit, net_limit_monthly: netLimit, estimated_net_income: Math.round(math.steps.net_income), ...Object.fromEntries(Object.entries(math.steps).map(([k, v]) => [k, Math.round(v * 100) / 100])) };
  const estimate = { label: "Estimated monthly SNAP benefit", monthly_amount: math.benefit, max_for_size: math.steps.max_allotment, how: `Maximum for ${size} (${money(math.steps.max_allotment)}) minus 30% of estimated net income (${money(math.steps.net_income)}).` };
  const reasons = [];
  if (gross <= flLimit) {
    reasons.push(`Your monthly income before taxes (${money(gross)}) is at or under Florida's limit for ${size} ${size === 1 ? "person" : "people"} (${money(flLimit)}, 200% of the poverty line).`);
    if (math.benefit > 0) {
      reasons.push(`After the standard deductions, your estimated net income is ${money(math.steps.net_income)}, so the estimate is about ${money(math.benefit)} a month.`);
      return makeResult(rules, period, { status: "likely_eligible", headline: "Likely eligible for SNAP", reasons, numbers, estimate, unverified: math.unverified });
    }
    reasons.push(`But after deductions your estimated net income (${money(math.steps.net_income)}) is high enough that the estimated benefit is $0. Costs this screener did not ask about could change that.`);
    return makeResult(rules, period, { status: "may_be_eligible", headline: "Under the income limit, but the estimate is $0", reasons, numbers, estimate, unverified: math.unverified });
  }
  if (elderly && math.steps.net_income <= netLimit && math.benefit > 0) {
    reasons.push(`Your income is over Florida's 200% limit (${money(flLimit)}), but someone is 60 or older or disabled, so only the net income test applies. Your estimated net income (${money(math.steps.net_income)}) is under the limit (${money(netLimit)}).`);
    reasons.push(`An asset limit of ${money(period.asset_limit_elderly_disabled)} applies in this case.`);
    return makeResult(rules, period, { status: "may_be_eligible", headline: "May be eligible for SNAP", reasons, numbers, estimate, unverified: math.unverified });
  }
  reasons.push(`Your monthly income before taxes (${money(gross)}) is over Florida's limit for ${size} ${size === 1 ? "person" : "people"} (${money(flLimit)}).`);
  if (elderly) reasons.push(`Your estimated net income (${money(math.steps.net_income)}) is also over the net limit (${money(netLimit)}).`);
  return makeResult(rules, period, { status: "likely_not_eligible", headline: "Income is over the SNAP limit", reasons, numbers, unverified: math.unverified });
}

/** Look up SNAP stores in one ZIP code from USDA FNS's public retailer layer. */
export async function findStores(args, fetchImpl = fetch) {
  if (!/^\d{5}$/.test(args.zip)) return refuse("Give a 5-digit ZIP code.", "zip");
  const limit = args.limit ?? 8;
  const where = `Zip_Code='${args.zip}' AND State='FL'`;
  const query = new URLSearchParams({ where, outFields: "Store_Name,Store_Street_Address,City,State,Zip_Code,Store_Type", orderByFields: "Store_Name", returnGeometry: "false", resultRecordCount: String(limit), f: "json" });
  const countQuery = new URLSearchParams({ where, returnCountOnly: "true", f: "json" });
  const readJson = async (url) => {
    const response = await fetchImpl(url, { credentials: "omit", signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error("USDA's retailer data did not answer.");
    const text = await response.text();
    if (text.length > 1_000_000) throw new Error("USDA's retailer data returned too much data.");
    try { return JSON.parse(text); } catch { throw new Error("USDA's retailer data did not return JSON."); }
  };
  const [rows, count] = await Promise.all([
    readJson(`${RETAILERS}?${query}`),
    readJson(`${RETAILERS}?${countQuery}`),
  ]);
  if (rows.error || count.error) throw new Error("USDA's retailer data did not answer.");
  if (!Array.isArray(rows.features) || !Number.isFinite(Number(count.count))) {
    throw new Error("USDA's retailer data returned an unusable answer.");
  }
  return {
    ok: true,
    zip: args.zip,
    total_in_zip: Number(count.count),
    stores: rows.features.map(({ attributes: a }) => ({
      name: String(a?.Store_Name || "Store"),
      address: `${a?.Store_Street_Address || ""}, ${a?.City || ""}, ${a?.State || ""} ${a?.Zip_Code || ""}`.replace(/^, /, ""),
      type: String(a?.Store_Type || ""),
    })),
    source: { title: "USDA FNS SNAP retailer locations (live)", url: "https://www.fns.usda.gov/snap/retailer-locator" },
    note: "Store data comes live from USDA. Call ahead: a store's SNAP status can change.",
  };
}

export const Program = {
  accepts: { check_eligibility: ACCEPTS, find_snap_stores: ["zip"] },
  checkSchema: schemaFor(ACCEPTS, REQUIRED),
  screen(rules, input) {
    return screenSnap(rules, input);
  },
  extraActions: [
    {
      name: "find_snap_stores",
      description: "Find stores that take SNAP in one Florida ZIP code, live from USDA's retailer data. Needs only the ZIP code. Changes nothing.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["zip"],
        properties: {
          zip: { type: "string", minLength: 5, maxLength: 5, description: "A 5-digit Florida ZIP code." },
          limit: { type: "integer", minimum: 1, maximum: 10, description: "How many stores to list, 1 to 10. Default 8." },
        },
      },
      execute: (args) => findStores(args),
    },
  ],
};
