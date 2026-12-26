// Browser-side guards for the navigator. Pure helpers are exported so unit tests
// can check them without a DOM. Nothing here sends household answers anywhere.

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const PRIVATE_HOST = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.|169\.254\.|0\.0\.0\.0$|\[::\]$)/;
const STATUSES = new Set(["likely_eligible", "may_be_eligible", "likely_not_eligible", "cannot_tell"]);
const MAX_JSON_CHARS = 1_000_000;

export function isLoopbackHost(hostname) {
  return LOOPBACK.has(hostname);
}

/** True when a URL is safe to fetch or open from this page. */
export function allowedPublicUrl(url, { allowLocalHttp = true } = {}) {
  let parsed;
  try { parsed = url instanceof URL ? url : new URL(url); } catch { return false; }
  if (parsed.username || parsed.password) return false;
  if (parsed.protocol === "https:") return !PRIVATE_HOST.test(parsed.hostname) || isLoopbackHost(parsed.hostname);
  if (parsed.protocol === "http:" && allowLocalHttp && isLoopbackHost(parsed.hostname)) return true;
  return false;
}

/** Resolve a path against a site base and refuse a different origin. */
export function sameOriginUrl(base, path) {
  const root = new URL(base.endsWith("/") ? base : `${base}/`);
  const url = new URL(path, root);
  if (url.origin !== root.origin) throw new Error("That file is not on the site's own origin.");
  if (url.username || url.password) throw new Error("URLs with credentials are not allowed.");
  if (!allowedPublicUrl(url)) throw new Error("Only https:// (or local loopback http://) URLs are supported.");
  return url.href;
}

/**
 * Normalize a visitor-entered agentic site URL. Production peers must be HTTPS.
 * Loopback HTTP is allowed so local program sites still work.
 */
export function normalizePeerBase(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) throw new Error("Enter a site URL (for example, https://sns-snap-fl.onrender.com).");
  let url;
  try { url = new URL(trimmed); } catch { throw new Error("Enter a full URL, including https://."); }
  if (url.username || url.password) throw new Error("URLs with credentials are not allowed.");
  if (!allowedPublicUrl(url)) {
    throw new Error("Only https:// URLs are supported, except local http://127.0.0.1 or http://localhost.");
  }
  if (PRIVATE_HOST.test(url.hostname) && !isLoopbackHost(url.hostname)) {
    throw new Error("Private network addresses cannot be inspected from this page.");
  }
  if (url.pathname.endsWith("/agent-manifest.json")) {
    url.pathname = url.pathname.slice(0, -"/agent-manifest.json".length) || "/";
  }
  url.search = "";
  url.hash = "";
  return url.href.replace(/\/$/, "");
}

/** An https: (or local http:) href, or null when the value is not a safe link. */
export function safeHref(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(value, "https://invalid.example/");
    if (!allowedPublicUrl(url)) return null;
    if (url.protocol === "https:" || (url.protocol === "http:" && isLoopbackHost(url.hostname))) return url.href;
  } catch { /* not a URL */ }
  return null;
}

/** Read JSON with a timeout, no cookies, and a size cap. */
export async function fetchJson(url, { timeoutMs = 15000, maxChars = MAX_JSON_CHARS } = {}) {
  const href = typeof url === "string" ? url : url.href;
  if (!allowedPublicUrl(href)) throw new Error("That address is not allowed.");
  const response = await fetch(href, { credentials: "omit", signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`${new URL(href).host} answered ${response.status}.`);
  const text = await response.text();
  if (text.length > maxChars) throw new Error(`${new URL(href).host} returned too much data.`);
  try { return JSON.parse(text); } catch { throw new Error(`${new URL(href).host} did not return JSON.`); }
}

/** Pull a usable poverty-guideline figure out of the HHS payload. */
export function parsePovertyBody(body, householdSize) {
  const income = Number(body?.data?.income);
  const year = Number(body?.data?.year);
  const size = Number(body?.data?.household_size ?? householdSize);
  if (!Number.isFinite(income) || income <= 0) throw new Error("HHS returned no poverty guideline for that household size.");
  if (!Number.isInteger(year) || year < 2000) throw new Error("HHS returned an unusable year.");
  if (!Number.isInteger(size) || size !== householdSize) throw new Error("HHS returned a guideline for a different household size.");
  return { income, year, household_size: size };
}

/** Fail closed when a program site returns a result the page cannot show safely. */
export function assertScreeningResult(result) {
  if (!result || typeof result !== "object") throw new Error("The program site returned no result.");
  if (result.ok === false) throw new Error(result.reason || "The program site refused the request.");
  if (result.ok !== true) throw new Error("The program site returned an incomplete result.");
  if (!STATUSES.has(result.status)) throw new Error("The program site returned an unknown status.");
  if (typeof result.headline !== "string" || !result.headline.trim()) throw new Error("The program site returned no headline.");
  if (!Array.isArray(result.reasons)) throw new Error("The program site returned no reasons.");
  if (result.reasons.some((line) => typeof line !== "string")) throw new Error("The program site returned unreadable reasons.");
  return result;
}

const FORM_LIMITS = {
  household_size: { integer: true, min: 1, max: 20, label: "how many people are in your household (1 to 20)" },
  monthly_earned_income: { min: 0, max: 100000, label: "pay from work (0 to 100,000)" },
  monthly_other_income: { min: 0, max: 100000, label: "other income (0 to 100,000)" },
  monthly_dependent_care: { min: 0, max: 20000, label: "child or dependent care (0 to 20,000)" },
  monthly_medical_costs_elderly_disabled: { min: 0, max: 20000, label: "medical costs (0 to 20,000)" },
  monthly_housing_cost: { min: 0, max: 20000, label: "rent or mortgage (0 to 20,000)" },
  pregnant_women: { integer: true, min: 0, max: 20, label: "pregnant people (0 to 20)" },
  expected_babies: { integer: true, min: 0, max: 20, label: "babies expected (0 to 20)" },
  new_moms: { integer: true, min: 0, max: 20, label: "new moms (0 to 20)" },
  children_under_5: { integer: true, min: 0, max: 20, label: "children under 5 (0 to 20)" },
};

/**
 * Check the navigator form values. Empty optional numbers count as 0.
 * :return: {{ok: true, values}|{ok: false, field, message}}
 */
export function validateFormValues(raw) {
  const values = {};
  for (const [field, rule] of Object.entries(FORM_LIMITS)) {
    const text = raw[field];
    const empty = text === "" || text === undefined || text === null;
    if (field === "household_size" && empty) {
      return { ok: false, field, message: `Please enter ${rule.label}.` };
    }
    const number = empty ? 0 : Number(text);
    if (!Number.isFinite(number) || number < rule.min || number > rule.max || (rule.integer && !Number.isInteger(number))) {
      return { ok: false, field, message: `Please enter ${rule.label}.` };
    }
    values[field] = number;
  }
  const zip = String(raw.zip || "").trim();
  if (zip && !/^\d{5}$/.test(zip)) return { ok: false, field: "zip", message: "The ZIP code needs 5 digits, or leave it empty." };
  values.zip = zip;
  const gross = Math.round((values.monthly_earned_income + values.monthly_other_income) * 100) / 100;
  if (gross > 100000) return { ok: false, field: "monthly_earned_income", message: "Please enter monthly income of 100,000 or less in total." };
  values.monthly_gross_income = gross;
  return { ok: true, values };
}
