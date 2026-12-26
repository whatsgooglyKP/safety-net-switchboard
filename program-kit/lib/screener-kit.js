// Safety Net Switchboard program kit: shared, deterministic screening helpers.
// Copied unchanged into every program site as js/screener-kit.js by tools/sync.mjs.
// Nothing here calls a language model. Every number comes from the site's rules.json.
// MIT License. Unofficial screener: results are estimates, not eligibility decisions.

export const KIT_VERSION = "0.1.0";

/** The words every result carries, so no caller can show a result without them. */
export const DISCLAIMER = "Unofficial screener. This is an estimate from published rules, not a decision. Only the agency that runs the program can decide eligibility.";

/** Today's date as YYYY-MM-DD in the visitor's own time zone. */
export function todayIso(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/**
 * Pick the rules period that covers a date. A period with no effective_from or
 * effective_to is open on that side. Returns null when no period covers the date,
 * so the caller fails closed instead of using stale numbers.
 */
export function selectPeriod(rules, asOf) {
  const periods = Array.isArray(rules?.periods) ? rules.periods : [];
  return periods.find((p) => (!p.effective_from || p.effective_from <= asOf)
    && (!p.effective_to || asOf <= p.effective_to)) || null;
}

/**
 * Read a household-size table: {by_size: [size 1, size 2, ...], each_additional}.
 * Returns null when the size is beyond the table and no verified per-person step exists.
 */
export function bySize(table, size) {
  if (!table || !Array.isArray(table.by_size) || !Number.isInteger(size) || size < 1) return null;
  if (size <= table.by_size.length) return table.by_size[size - 1];
  if (typeof table.each_additional !== "number") return null;
  return table.by_size[table.by_size.length - 1] + (size - table.by_size.length) * table.each_additional;
}

/** Format whole dollars for people: 1234.5 -> "$1,235". */
export function money(value) {
  return `$${Math.round(value).toLocaleString("en-US")}`;
}

/** Monthly value of an annual limit, in cents-precise dollars (no rounding). */
export function monthlyOf(annual) {
  return annual / 12;
}

/**
 * Keep only allowed fields, the same deny-by-default rule as the runtime's
 * filterSlyData. An allow value of true passes the field; an array passes only those
 * values of an array field (for example, only "snap" out of current_benefits).
 */
export function filterFields(data, allow) {
  const out = {};
  if (!data || !allow) return out;
  for (const [key, rule] of Object.entries(allow)) {
    if (!Object.hasOwn(data, key) || data[key] === undefined || data[key] === null || data[key] === "") continue;
    if (rule === true) out[key] = data[key];
    else if (Array.isArray(rule) && Array.isArray(data[key])) out[key] = data[key].filter((v) => rule.includes(v));
  }
  return out;
}

/** The sources a period's numbers came from, de-duplicated, for the result card. */
export function periodSources(rules, period) {
  const ids = new Set(period?.sources || []);
  return (rules.sources || []).filter((s) => ids.has(s.id)).map(({ title, url, effective, checked }) => ({ title, url, effective, checked }));
}

/** Build a result in the one shape every program returns. */
export function makeResult(rules, period, fields) {
  return {
    ok: true,
    program: rules.program,
    program_id: rules.program_id,
    unofficial: true,
    disclaimer: DISCLAIMER,
    status: fields.status,
    headline: fields.headline,
    reasons: fields.reasons || [],
    numbers: fields.numbers || {},
    estimate: fields.estimate || null,
    next_steps: rules.next_steps || [],
    notes: [...(rules.notes || []), ...(fields.notes || [])],
    rules_period: period ? { name: period.name, effective_from: period.effective_from || null, effective_to: period.effective_to || null } : null,
    sources: period ? periodSources(rules, period) : [],
    unverified: [...(period?.unverified || []), ...(fields.unverified || [])],
    counts_as_eligible_through: rules.screen?.categorical?.programs || [],
    kit_version: KIT_VERSION,
  };
}

/** A refusal: nothing was screened, and the reason says why. */
export function refuse(reason, field) {
  return field ? { ok: false, reason, field } : { ok: false, reason };
}

/** Fail closed when the rules do not cover the date. */
export function noPeriod(rules, asOf) {
  return refuse(`This site's ${rules.program} rules do not cover ${asOf}, so it did not screen. The rules file needs an update from the official source.`);
}

/**
 * The generic screen for an income-limit program: an optional "who it is for" gate,
 * optional required yes/no answers, categorical eligibility through other programs,
 * then gross income against the period's limit table. rules.screen configures it.
 */
export function thresholdScreen(rules, input) {
  const invalid = validateScreenInput(input);
  if (invalid) return invalid;
  const asOf = input.as_of || todayIso();
  const period = selectPeriod(rules, asOf);
  if (!period) return noPeriod(rules, asOf);
  const cfg = rules.screen;
  const reasons = [];
  // Who the program is for, such as WIC's pregnant women, new moms and young children.
  if (cfg.category_gate) {
    const count = cfg.category_gate.inputs.reduce((sum, key) => sum + (Number(input[key]) || 0), 0);
    if (count < 1) {
      return makeResult(rules, period, { status: "likely_not_eligible", headline: "Not a match for this household", reasons: [cfg.category_gate.reason] });
    }
  }
  for (const req of cfg.required_answers || []) {
    if (input[req.input] !== req.must_be) {
      return makeResult(rules, period, { status: input[req.input] === undefined ? "cannot_tell" : "likely_not_eligible", headline: input[req.input] === undefined ? "Need one more answer" : "Not a match for this household", reasons: [req.reason] });
    }
  }
  let size = input.household_size;
  for (const key of cfg.size_adders || []) size += Number(input[key]) || 0;
  const limit = bySize(period[cfg.limit_key], size);
  const income = input.monthly_gross_income;
  const limitMonthly = limit === null ? null : (cfg.limit_basis === "annual" ? monthlyOf(limit) : limit);
  const numbers = { household_size_counted: size, monthly_gross_income: income };
  if (limitMonthly !== null) {
    numbers.income_limit_monthly = Math.floor(limitMonthly);
    if (cfg.limit_basis === "annual") numbers.income_limit_annual = limit;
  }
  const benefits = Array.isArray(input.current_benefits) ? input.current_benefits : [];
  const via = (cfg.categorical?.programs || []).filter((p) => benefits.includes(p));
  if (via.length) {
    reasons.push(`${cfg.categorical.reason} You said you get: ${via.map((p) => cfg.categorical.labels[p] || p).join(", ")}.`);
    return makeResult(rules, period, { status: "likely_eligible", headline: cfg.headlines.likely_eligible, reasons, numbers, estimate: period.benefit || null });
  }
  if (limitMonthly === null) {
    return makeResult(rules, period, { status: "cannot_tell", headline: "Ask the program directly", reasons: [cfg.too_large_reason || `This site has no verified income limit for a household of ${size}.`], numbers });
  }
  if (income <= limitMonthly) {
    reasons.push(`Your household's monthly income before taxes (${money(income)}) is at or under the limit for ${size} ${size === 1 ? "person" : "people"} (${money(Math.floor(limitMonthly))} a month).`);
    return makeResult(rules, period, { status: "likely_eligible", headline: cfg.headlines.likely_eligible, reasons, numbers, estimate: period.benefit || null });
  }
  reasons.push(`Your household's monthly income before taxes (${money(income)}) is over the limit for ${size} ${size === 1 ? "person" : "people"} (${money(Math.floor(limitMonthly))} a month) by about ${money(income - limitMonthly)}.`);
  if (cfg.categorical) reasons.push(`${cfg.categorical.reason.replace(/\.$/, "")} if anyone in the household gets ${cfg.categorical.programs.map((p) => cfg.categorical.labels[p] || p).join(", ")}.`);
  return makeResult(rules, period, { status: "likely_not_eligible", headline: cfg.headlines.likely_not_eligible, reasons, numbers });
}

/** Load the site's rules.json from a URL on the site's own origin. */
export async function loadRules(url) {
  const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`rules.json answered ${response.status}`);
  const text = await response.text();
  if (text.length > 1_000_000) throw new Error("rules.json is too large to read.");
  try { return JSON.parse(text); } catch { throw new Error("rules.json is not valid JSON."); }
}

/**
 * Refuse screening input the schema would also reject, so a bad call cannot
 * produce a made-up eligibility answer.
 */
export function validateScreenInput(input) {
  if (!input || typeof input !== "object") return refuse("The screening request was empty.");
  if (!Number.isInteger(input.household_size) || input.household_size < 1 || input.household_size > 20) {
    return refuse("household_size must be a whole number from 1 to 20.", "household_size");
  }
  if (typeof input.monthly_gross_income !== "number" || !Number.isFinite(input.monthly_gross_income)
      || input.monthly_gross_income < 0 || input.monthly_gross_income > 100000) {
    return refuse("monthly_gross_income must be a number from 0 to 100000.", "monthly_gross_income");
  }
  if (input.as_of !== undefined && (typeof input.as_of !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(input.as_of))) {
    return refuse("as_of must be a date in YYYY-MM-DD form.", "as_of");
  }
  return crossCheck(input);
}

/**
 * Describe the period that applies today, for get_program_rules: the limits table,
 * the sources and dates, and any value marked unverified.
 */
export function rulesSummary(rules, asOf = todayIso()) {
  const period = selectPeriod(rules, asOf);
  return {
    ok: true,
    program: rules.program,
    program_id: rules.program_id,
    unofficial: true,
    disclaimer: DISCLAIMER,
    who_it_is_for: rules.who_it_is_for,
    as_of: asOf,
    rules_period: period ? { name: period.name, effective_from: period.effective_from || null, effective_to: period.effective_to || null } : null,
    current_period: period ? Object.fromEntries(Object.entries(period).filter(([k]) => !["sources"].includes(k))) : null,
    periods_available: (rules.periods || []).map((p) => ({ name: p.name, effective_from: p.effective_from || null, effective_to: p.effective_to || null })),
    notes: rules.notes || [],
    next_steps: rules.next_steps || [],
    sources: period ? periodSources(rules, period) : (rules.sources || []),
    unverified: period?.unverified || [],
  };
}

/** Benefits a household may already get, by the one vocabulary every site shares. */
export const BENEFIT_CODES = ["snap", "medicaid", "ssi", "tanf", "public_housing", "veterans_pension"];

/**
 * The shared field vocabulary. A program site accepts a subset, and the navigator
 * sends a program only the fields both sides allow. No field identifies a person.
 */
export const FIELD_SCHEMAS = {
  household_size: { type: "integer", minimum: 1, maximum: 20, description: "People who live together and buy and make food together, not counting unborn babies." },
  monthly_gross_income: { type: "number", minimum: 0, maximum: 100000, description: "The household's total monthly income before taxes, in dollars, from all sources." },
  monthly_earned_income: { type: "number", minimum: 0, maximum: 100000, description: "The part of monthly_gross_income that comes from work, in dollars." },
  has_elderly_or_disabled: { type: "boolean", description: "True when someone in the household is 60 or older or has a disability." },
  monthly_dependent_care: { type: "number", minimum: 0, maximum: 20000, description: "Monthly child or dependent care paid so an adult can work, look for work or train, in dollars." },
  monthly_medical_costs_elderly_disabled: { type: "number", minimum: 0, maximum: 20000, description: "Monthly out-of-pocket medical costs of household members 60 or older or disabled, in dollars." },
  monthly_housing_cost: { type: "number", minimum: 0, maximum: 20000, description: "Monthly rent or mortgage, plus property tax and home insurance, in dollars. Not utilities." },
  pays_heating_or_cooling: { type: "boolean", description: "True when the household pays its own heating or cooling (electric or gas) bill." },
  pregnant_women: { type: "integer", minimum: 0, maximum: 20, description: "How many people in the household are pregnant." },
  expected_babies: { type: "integer", minimum: 0, maximum: 20, description: "How many unborn babies the household expects (twins count as 2)." },
  new_moms: { type: "integer", minimum: 0, maximum: 20, description: "How many people had a baby in the last 12 months (postpartum or breastfeeding)." },
  children_under_5: { type: "integer", minimum: 0, maximum: 20, description: "How many infants and children under 5 live in the household." },
  current_benefits: { type: "array", maxItems: 6, items: { type: "string", enum: BENEFIT_CODES }, description: "Benefits someone in the household gets now." },
  zip: { type: "string", minLength: 5, maxLength: 5, description: "A 5-digit Florida ZIP code, only to find nearby stores." },
  as_of: { type: "string", format: "date", description: "Optional screening date, YYYY-MM-DD. Leave it out to use today." },
};

/** An action input schema for some shared fields, rejecting any other field. */
export function schemaFor(names, required = []) {
  const properties = {};
  for (const name of names) {
    if (!FIELD_SCHEMAS[name]) throw new Error(`Unknown field ${name}`);
    properties[name] = FIELD_SCHEMAS[name];
  }
  return { type: "object", additionalProperties: false, required, properties };
}

/** Check cross-field rules the JSON Schema subset cannot say. */
export function crossCheck(input) {
  if (typeof input.monthly_earned_income === "number" && typeof input.monthly_gross_income === "number"
      && input.monthly_earned_income > input.monthly_gross_income) {
    return refuse("monthly_earned_income cannot be more than monthly_gross_income.", "monthly_earned_income");
  }
  return null;
}

/**
 * Compare a limits table with live HHS poverty guidelines, to catch a stale or
 * mistyped rules file. Returns {checked, mismatches}. Needs network access.
 */
export async function checkAgainstHhs(period, fetchImpl = fetch) {
  const check = period?.fpg_check;
  if (!check) return { checked: false, mismatches: [] };
  const table = period[check.table];
  const mismatches = [];
  for (let size = 1; size <= table.by_size.length; size += 1) {
    const response = await fetchImpl(`https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines/api/${check.year}/us/${size}`, { credentials: "omit" });
    if (!response.ok) return { checked: false, mismatches, error: `HHS answered ${response.status}` };
    const body = await response.json();
    const expected = Math.ceil(Math.round(Number(body.data.income) * check.percent) / 100);
    if (Math.abs(expected - table.by_size[size - 1]) > 1) mismatches.push({ size, table: table.by_size[size - 1], hhs_based: expected });
  }
  return { checked: true, year: check.year, percent: check.percent, mismatches };
}
