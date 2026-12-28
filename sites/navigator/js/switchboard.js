// Safety Net Switchboard navigator: the family-facing page.
// It keeps the visitor's answers in this tab (private context), asks before each
// contact with another site, sends each program site only the fields both sides allow,
// and shows plain-language result cards. Program sites do all eligibility math with
// their own code on their own origin, through their published action bridge.
import { ActionBridgeClient } from "../runtime/action-transport.js";
import { filterSlyData } from "../runtime/kernel.js";
import { filterFields, money } from "./screener-kit.js";
import { ActivityPanel, withheldFrom } from "./activity-panel.js";
import { PeerInspector } from "./peer-inspector.js";
import { assertScreeningResult, fetchJson, parsePovertyBody, safeHref, sameOriginUrl, validateFormValues } from "./guards.js";

const FIELD_LABELS = {
  household_size: "Household size",
  monthly_gross_income: "Monthly income before taxes",
  monthly_earned_income: "Monthly pay from work",
  has_elderly_or_disabled: "Someone 60+ or disabled",
  monthly_dependent_care: "Monthly child or dependent care",
  monthly_medical_costs_elderly_disabled: "Monthly medical costs (60+ or disabled)",
  monthly_housing_cost: "Monthly rent or mortgage",
  pays_heating_or_cooling: "Pays own heating or cooling bill",
  pregnant_women: "Pregnant",
  expected_babies: "Babies expected",
  new_moms: "New moms (last 12 months)",
  children_under_5: "Children under 5",
  current_benefits: "Benefits you get now",
  zip: "ZIP code",
};
const BENEFIT_LABELS = { snap: "SNAP", medicaid: "Medicaid", ssi: "SSI", tanf: "TANF (cash assistance)", public_housing: "Public housing", veterans_pension: "Veterans Pension" };
const MONEY_FIELDS = new Set(["monthly_gross_income", "monthly_earned_income", "monthly_dependent_care", "monthly_medical_costs_elderly_disabled", "monthly_housing_cost"]);
const STATUS = {
  likely_eligible: { label: "Likely eligible", cls: "good" },
  may_be_eligible: { label: "May be eligible", cls: "maybe" },
  likely_not_eligible: { label: "Likely not eligible", cls: "no" },
  cannot_tell: { label: "Can't tell yet", cls: "maybe" },
};
const HHS = "https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines/api";

function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

function safeLink(text, href, extra = {}) {
  const safe = safeHref(href);
  if (!safe) return document.createTextNode(text);
  return el("a", text, { href: safe, rel: "noopener noreferrer", ...extra });
}

/** A field's value as people read it. */
export function showValue(key, value) {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.length ? value.map((v) => BENEFIT_LABELS[v] || v).join(", ") : "None";
  if (MONEY_FIELDS.has(key)) return money(value);
  return String(value);
}

/**
 * The fields one destination may receive: the navigator's policy for that action,
 * narrowed to what the program's manifest accepts, then filtered with the runtime's own
 * deny-by-default sly_data rule and per-value lists.
 */
export function shareFor(context, policy, accepted) {
  const allow = {};
  for (const [key, rule] of Object.entries(policy || {})) {
    if (!accepted || accepted.includes(key)) allow[key] = rule;
  }
  const keys = Object.keys(filterSlyData(context, Object.keys(allow)));
  return filterFields(Object.fromEntries(keys.map((k) => [k, context[k]])), allow);
}

export class Switchboard {
  static programs = [];
  static results = new Map();
  static log = [];
  static poverty = null;
  static running = false;
  static runSeq = 0;
  static activity = new ActivityPanel();
  static navigatorIdentity = {};

  /** The page object the assistant's actions call. */
  static page = {
    householdFacts: () => Switchboard.householdFacts(),
    setAnswers: (answers) => Switchboard.setAnswers(answers),
    results: () => Switchboard.resultsSummary(),
    directory: () => Switchboard.directory(),
  };

  static async init() {
    Switchboard.programs = await fetchJson(new URL("../programs.json", import.meta.url));
    Switchboard.activity.programs = Switchboard.programs;
    Switchboard.activity.hhsOrigin = new URL(HHS).origin;
    Switchboard.activity.render();
    try {
      const manifest = await fetchJson(new URL("../agent-manifest.json", import.meta.url));
      const network = manifest.networks?.[0];
      Switchboard.navigatorIdentity = { network: network?.name, agent: network?.front_man };
    } catch { /* the panel then shows generic names */ }
    Switchboard.activity.mount();
    new PeerInspector({
      activity: Switchboard.activity,
      getContext: () => Switchboard.readForm(),
      programs: Switchboard.programs,
    }).mount();
    const form = document.querySelector("#intake");
    form.addEventListener("submit", (event) => { event.preventDefault(); Switchboard.run(); });
    document.querySelector("#clear").addEventListener("click", () => Switchboard.clear());
    Switchboard.renderDirectory();
  }

  /** Read the form into the private context. Nothing leaves the tab here. */
  static readForm() {
    const f = document.querySelector("#intake").elements;
    const checked = validateFormValues({
      household_size: f.household_size.value,
      monthly_earned_income: f.monthly_earned_income.value,
      monthly_other_income: f.monthly_other_income.value,
      monthly_dependent_care: f.monthly_dependent_care.value,
      monthly_medical_costs_elderly_disabled: f.monthly_medical_costs_elderly_disabled.value,
      monthly_housing_cost: f.monthly_housing_cost.value,
      pregnant_women: f.pregnant_women.value,
      expected_babies: f.expected_babies.value,
      new_moms: f.new_moms.value,
      children_under_5: f.children_under_5.value,
      zip: f.zip.value,
    });
    const values = checked.ok ? checked.values : {
      household_size: f.household_size.value === "" ? null : Number(f.household_size.value),
      monthly_earned_income: f.monthly_earned_income.value === "" ? 0 : Number(f.monthly_earned_income.value),
      monthly_other_income: f.monthly_other_income.value === "" ? 0 : Number(f.monthly_other_income.value),
      monthly_gross_income: 0,
      monthly_dependent_care: 0,
      monthly_medical_costs_elderly_disabled: 0,
      monthly_housing_cost: 0,
      pregnant_women: 0,
      expected_babies: 0,
      new_moms: 0,
      children_under_5: 0,
      zip: f.zip.value.trim(),
    };
    const context = {
      household_size: values.household_size,
      monthly_gross_income: checked.ok ? values.monthly_gross_income : Math.round(((Number(values.monthly_earned_income) || 0) + (Number(values.monthly_other_income) || 0)) * 100) / 100,
      monthly_earned_income: values.monthly_earned_income,
      has_elderly_or_disabled: f.has_elderly_or_disabled.checked,
      monthly_dependent_care: values.monthly_dependent_care,
      monthly_medical_costs_elderly_disabled: values.monthly_medical_costs_elderly_disabled,
      monthly_housing_cost: values.monthly_housing_cost,
      pays_heating_or_cooling: f.pays_heating_or_cooling.checked,
      pregnant_women: values.pregnant_women,
      // Each pregnancy is at least one expected baby, even if that box was left at 0.
      expected_babies: Math.max(values.expected_babies, values.pregnant_women),
      new_moms: values.new_moms,
      children_under_5: values.children_under_5,
      current_benefits: [...document.querySelectorAll("input[name=current_benefits]:checked")].map((c) => c.value),
      zip: values.zip,
    };
    if (!context.has_elderly_or_disabled) context.monthly_medical_costs_elderly_disabled = 0;
    return context;
  }

  /** The answers for the assistant, without the ZIP code. */
  static householdFacts() {
    const { zip, ...facts } = Switchboard.readForm();
    const f = document.querySelector("#intake").elements;
    return { ok: true, complete: Number.isInteger(facts.household_size) && facts.household_size >= 1, monthly_other_income: f.monthly_other_income.value === "" ? 0 : Number(f.monthly_other_income.value), ...facts, zip_given: Boolean(zip) };
  }

  /** Fill the form from the assistant, only with the fields it gives. */
  static setAnswers(answers) {
    const f = document.querySelector("#intake").elements;
    for (const [key, value] of Object.entries(answers)) {
      if (key === "current_benefits") {
        for (const box of document.querySelectorAll("input[name=current_benefits]")) box.checked = value.includes(box.value);
      } else if (typeof value === "boolean") f[key].checked = value;
      else if (f[key]) f[key].value = String(value);
    }
    return { ...Switchboard.householdFacts(), note: "The form on the page now shows these answers. The visitor still starts the check with the page's button." };
  }

  static directory() {
    return {
      ok: true,
      programs: Switchboard.programs.map((p) => ({ id: p.id, name: p.label, page: p.page_url, network_url: p.network_url, tool: p.tool_name, receives: Object.fromEntries(Object.entries(p.share).map(([action, rules]) => [action, Object.keys(rules)])) })),
      never_shared: ["name", "address", "phone", "email", "Social Security number", "case numbers"],
    };
  }

  static resultsSummary() {
    const out = [];
    for (const p of Switchboard.programs) {
      const r = Switchboard.results.get(p.id);
      if (!r) out.push({ program: p.label, state: "not checked yet" });
      else if (r.skipped) out.push({ program: p.label, state: "visitor skipped this site" });
      else if (r.error) out.push({ program: p.label, state: "could not check", reason: r.error });
      else out.push({ program: p.label, state: "checked", status: r.result.status, headline: r.result.headline, reasons: r.result.reasons, estimate: r.result.estimate, rules_period: r.result.rules_period, next_steps: r.result.next_steps, page: p.page_url });
    }
    return { ok: true, poverty_guideline: Switchboard.poverty, results: out, plan: Switchboard.planLines() };
  }

  static renderDirectory() {
    const list = document.querySelector("#directory");
    list.replaceChildren();
    for (const p of Switchboard.programs) {
      const li = el("li");
      li.append(safeLink(p.label, p.page_url), document.createTextNode(` (${p.host}): ${p.purpose}. Receives only: ${Object.keys(p.share.check_eligibility).map((k) => FIELD_LABELS[k] || k).join(", ")}.`));
      list.append(li);
    }
  }

  static note(origin, what, decision) {
    const entry = { time: new Date().toLocaleTimeString(), origin, what, decision };
    Switchboard.log.push(entry);
    const list = document.querySelector("#activity");
    if (list) list.append(el("li", `${entry.time} · ${origin} · ${what} · ${decision}`));
  }

  static stale(seq) {
    return seq !== Switchboard.runSeq;
  }

  static clear() {
    Switchboard.runSeq += 1;
    document.querySelector("#intake").reset();
    Switchboard.results.clear();
    Switchboard.log = [];
    Switchboard.poverty = null;
    Switchboard.running = false;
    document.querySelector("#cards").replaceChildren();
    document.querySelector("#plan").replaceChildren();
    document.querySelector("#activity").replaceChildren();
    Switchboard.activity.reset();
    document.querySelector("#results-section").hidden = true;
  }

  /**
   * A consent card: names the destination, the purpose and exactly what it will receive,
   * before any contact. Resolves "allow" or "skip".
   */
  static consentCard(container, { title, host, purpose, sends, id }) {
    const card = el("article", null, { class: "card consent", id: `consent-${id}`, "aria-labelledby": `consent-${id}-title` });
    card.append(el("p", "Permission needed", { class: "chip ask" }));
    card.append(el("h3", title, { id: `consent-${id}-title` }));
    const where = el("p");
    where.append(document.createTextNode("Contact "), el("strong", host), document.createTextNode(` to ${purpose}.`));
    card.append(where);
    const dl = el("dl", null, { class: "sends" });
    for (const [key, value] of Object.entries(sends)) {
      dl.append(el("dt", FIELD_LABELS[key] || key), el("dd", showValue(key, value)));
    }
    card.append(el("p", "It will receive only:", { class: "small" }), dl);
    card.append(el("p", "Nothing else leaves this tab: not your other answers, and never a name, address or contact details.", { class: "small muted" }));
    const actions = el("div", null, { class: "card-actions" });
    const allow = el("button", "Allow and check", { type: "button", class: "primary", "data-consent": "allow" });
    const skip = el("button", "Skip this site", { type: "button", "data-consent": "skip" });
    actions.append(allow, skip);
    card.append(actions);
    container.append(card);
    return new Promise((resolve) => {
      const answer = (decision) => { actions.remove(); card.classList.add(decision === "allow" ? "allowed" : "skipped"); card.querySelector(".chip").textContent = decision === "allow" ? "Allowed" : "Skipped"; resolve(decision); };
      allow.addEventListener("click", () => answer("allow"), { once: true });
      skip.addEventListener("click", () => answer("skip"), { once: true });
    });
  }

  /** Check the form, then offer one consent card per destination. */
  static async run() {
    if (Switchboard.running) return;
    const form = document.querySelector("#intake");
    const f = form.elements;
    const checked = validateFormValues({
      household_size: f.household_size.value,
      monthly_earned_income: f.monthly_earned_income.value,
      monthly_other_income: f.monthly_other_income.value,
      monthly_dependent_care: f.monthly_dependent_care.value,
      monthly_medical_costs_elderly_disabled: f.monthly_medical_costs_elderly_disabled.value,
      monthly_housing_cost: f.monthly_housing_cost.value,
      pregnant_women: f.pregnant_women.value,
      expected_babies: f.expected_babies.value,
      new_moms: f.new_moms.value,
      children_under_5: f.children_under_5.value,
      zip: f.zip.value,
    });
    const context = Switchboard.readForm();
    const error = document.querySelector("#form-error");
    if (!checked.ok) {
      error.textContent = checked.message;
      form.elements[checked.field]?.focus();
      return;
    }
    error.textContent = "";
    const seq = ++Switchboard.runSeq;
    Switchboard.running = true;
    Switchboard.results.clear();
    Switchboard.poverty = null;
    const section = document.querySelector("#results-section");
    section.hidden = false;
    const cards = document.querySelector("#cards");
    cards.replaceChildren();
    document.querySelector("#plan").replaceChildren(el("p", "Answer each permission card below. Each program site only sees what its card lists.", { class: "plan-prompt" }));
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    section.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
    Switchboard.activity.startRun(Switchboard.navigatorIdentity, [
      { label: "HHS poverty guidelines (live data)", origin: new URL(HHS).origin },
      ...Switchboard.programs.map((p) => ({ label: p.label, origin: new URL(p.base_url).origin, url: p.network_url, network: p.network, agent: p.front_man })),
    ]);
    const jobs = [Switchboard.offerPoverty(cards, context, seq)];
    for (const program of Switchboard.programs) jobs.push(Switchboard.offerProgram(cards, program, context, seq));
    document.querySelector("#consent-hhs [data-consent=allow]")?.focus();
    await Promise.allSettled(jobs);
    if (Switchboard.stale(seq)) return;
    Switchboard.running = false;
    Switchboard.renderPlan();
  }

  static async offerPoverty(container, context, seq) {
    const slot = el("div", null, { class: "slot" });
    container.append(slot);
    const hhsTo = { origin: new URL(HHS).origin, network: "HHS poverty guidelines API (live data, not an agent)" };
    const hhsOffered = { household_size: context.household_size };
    const decision = await Switchboard.consentCard(slot, { id: "hhs", title: "Look up the federal poverty guideline?", host: "aspe.hhs.gov", purpose: "read the official 2026 poverty guideline (HHS), to show where your income sits", sends: hhsOffered });
    if (Switchboard.stale(seq)) return;
    Switchboard.note("aspe.hhs.gov", "poverty guideline lookup", decision === "allow" ? "allowed" : "skipped");
    Switchboard.activity.consent({ peer: "hhs", label: "HHS poverty guidelines", to: hhsTo, decision: decision === "allow" ? "allowed" : "skipped", offered: hhsOffered });
    if (decision !== "allow") return;
    if (Switchboard.stale(seq)) return;
    const attempts = [];
    const startedAt = performance.now();
    Switchboard.activity.beginCall({ key: "hhs", peer: "hhs", label: "HHS poverty guidelines", to: hhsTo, action: "GET poverty guideline", shared: hhsOffered, withheld: withheldFrom(context, hhsOffered) });
    try {
      const year = new Date().getFullYear();
      let parsed = null;
      let body = null;
      for (const y of [year, year - 1]) {
        const url = `${HHS}/${y}/us/${context.household_size}`;
        try {
          body = await fetchJson(url, { timeoutMs: 25000 });
          attempts.push({ method: "GET", url, status: 200 });
          parsed = parsePovertyBody(body, context.household_size);
          break;
        } catch (error) {
          attempts.push({ method: "GET", url, status: error.message });
        }
      }
      if (!parsed) throw new Error("HHS returned no usable poverty guideline.");
      if (Switchboard.stale(seq)) return;
      const annual = parsed.income;
      Switchboard.poverty = { year: parsed.year, household_size: context.household_size, annual, percent_of_guideline: Math.round((context.monthly_gross_income * 12 / annual) * 100), source: "https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines" };
      slot.append(Switchboard.povertyCard());
      Switchboard.activity.endCall("hhs", { request: attempts, response: body, answer: `${Switchboard.poverty.percent_of_guideline}% of the ${Switchboard.poverty.year} poverty guideline (${money(annual)} a year for ${context.household_size})`, durationMs: performance.now() - startedAt });
    } catch (error) {
      if (Switchboard.stale(seq)) return;
      slot.append(Switchboard.errorCard(`Could not read the HHS guideline: ${error.message}. Nothing else changed.`));
      Switchboard.activity.endCall("hhs", { request: attempts, response: { error: error.message }, answer: `Could not read the HHS guideline: ${error.message}`, status: "error", durationMs: performance.now() - startedAt });
    }
    if (!Switchboard.stale(seq)) Switchboard.renderPlan();
  }

  static povertyCard() {
    const p = Switchboard.poverty;
    const card = el("article", null, { class: "card info", id: "hhs-card" });
    card.append(el("p", "From HHS, live", { class: "chip info" }), el("h3", `${p.percent_of_guideline}% of the ${p.year} poverty guideline`));
    card.append(el("p", `The ${p.year} federal poverty guideline for ${p.household_size} ${p.household_size === 1 ? "person" : "people"} is ${money(p.annual)} a year. Your income is about ${money(p.annual * p.percent_of_guideline / 100)} a year.`));
    const link = el("p", null, { class: "small" });
    link.append(safeLink("HHS poverty guidelines", p.source));
    card.append(link);
    return card;
  }

  static async offerProgram(container, program, context, seq) {
    const slot = el("div", null, { class: "slot", id: `slot-${program.id}` });
    container.append(slot);
    const upperBound = shareFor(context, program.share.check_eligibility, null);
    const decision = await Switchboard.consentCard(slot, { id: program.id, title: `Ask the ${program.label}?`, host: program.host, purpose: program.purpose, sends: upperBound });
    if (Switchboard.stale(seq)) return;
    Switchboard.note(program.host, `${program.label}: check_eligibility`, decision === "allow" ? "allowed" : "skipped");
    const peerTo = { origin: new URL(program.base_url).origin, network: program.network, agent: program.front_man, url: program.network_url };
    Switchboard.activity.consent({ peer: program.id, label: program.label, to: peerTo, decision: decision === "allow" ? "allowed" : "skipped", offered: upperBound });
    if (decision !== "allow") {
      Switchboard.results.set(program.id, { skipped: true });
      Switchboard.renderPlan();
      return;
    }
    const status = el("p", `Contacting ${program.host}…`, { class: "status-loading", role: "status" });
    slot.append(status);
    let client = null;
    try {
      const manifestUrl = sameOriginUrl(program.base_url, "agent-manifest.json");
      const discoverStart = performance.now();
      const manifest = await fetchJson(manifestUrl);
      if (Switchboard.stale(seq)) return;
      Switchboard.activity.discover({ peer: program.id, label: program.label, manifestUrl, manifest, durationMs: performance.now() - discoverStart });
      // Fail closed: the exact network must be published, with a bridge.
      if (!manifest.networks?.some((n) => n.name === program.network)) throw new Error(`${program.host} does not publish the network ${program.network}.`);
      if (!manifest.actions?.bridge) throw new Error(`${program.host} shares no actions.`);
      const accepted = manifest.x_switchboard?.accepts?.check_eligibility || null;
      const args = shareFor(context, program.share.check_eligibility, accepted);
      const published = manifest.networks?.find((n) => n.name === program.network);
      if (published?.front_man) peerTo.agent = published.front_man;
      const bridgeUrl = sameOriginUrl(program.base_url, manifest.actions.bridge);
      client = new ActionBridgeClient(bridgeUrl, manifest.brand);
      await client.connect();
      if (Switchboard.stale(seq)) return;
      const catalog = await client.request("catalog");
      if (Switchboard.stale(seq)) return;
      const check = catalog.find((a) => a.name === "check_eligibility" && a.effect === "read");
      if (!check) throw new Error(`${program.host} does not share a read-only check_eligibility action with this page.`);
      // Never send a field the program's own schema does not declare.
      for (const key of Object.keys(args)) if (!Object.hasOwn(check.inputSchema.properties, key)) delete args[key];
      if (Switchboard.stale(seq)) return;
      const requestId = crypto.randomUUID();
      const callKey = `call:${program.id}`;
      const callStart = performance.now();
      Switchboard.activity.beginCall({
        key: callKey, peer: program.id, label: program.label, to: { ...peerTo }, action: "check_eligibility",
        request: { type: "execute", name: "check_eligibility", args, requestId, bridge: bridgeUrl },
        shared: args, withheld: withheldFrom(context, args),
      });
      let result;
      try {
        result = await client.request("execute", { name: "check_eligibility", args, requestId });
      } catch (error) {
        if (!Switchboard.stale(seq)) Switchboard.activity.endCall(callKey, { response: { error: error.message }, answer: `Failed: ${error.message}`, status: "error", durationMs: performance.now() - callStart });
        throw error;
      }
      if (Switchboard.stale(seq)) return;
      status.remove();
      if (!result?.ok) {
        Switchboard.activity.endCall(callKey, { response: result, answer: `Refused: ${result?.reason || "no reason given"}`, status: "error", durationMs: performance.now() - callStart });
        throw new Error(result?.reason || "The program site refused the request.");
      }
      assertScreeningResult(result);
      Switchboard.activity.endCall(callKey, { response: result, answer: Switchboard.answerText(result), durationMs: performance.now() - callStart });
      Switchboard.results.set(program.id, { result, shared: args, catalog });
      slot.append(Switchboard.resultCard(program, result, args));
      if (catalog.some((a) => a.name === "find_snap_stores") && program.share.find_snap_stores) {
        slot.append(Switchboard.storesOffer(program, context, bridgeUrl, manifest.brand, seq));
      }
    } catch (error) {
      if (Switchboard.stale(seq)) return;
      status.remove();
      Switchboard.results.set(program.id, { error: error.message });
      slot.append(Switchboard.errorCard(`Could not check with ${program.host}: ${error.message} Nothing was screened.`));
    } finally {
      client?.dispose();
      if (!Switchboard.stale(seq)) Switchboard.renderPlan();
    }
  }

  /** A visible, labelled error so a failed check is not just red text. */
  static errorCard(message) {
    const card = el("article", null, { class: "card error", role: "alert" });
    card.append(el("p", "Couldn't complete this check", { class: "chip no" }));
    card.append(el("p", message));
    return card;
  }

  static resultCard(program, result, shared) {
    const status = STATUS[result.status] || STATUS.cannot_tell;
    const card = el("article", null, { class: `card result ${status.cls}`, "data-program": program.id, "data-status": result.status });
    card.append(el("p", status.label, { class: `chip ${status.cls}` }));
    card.append(el("h3", `${program.short}: ${result.headline}`));
    const reasons = el("ul");
    for (const r of result.reasons) reasons.append(el("li", r));
    card.append(reasons);
    const primarySource = result.sources?.[0];
    if (result.estimate) {
      const amount = typeof result.estimate.monthly_amount === "number" ? `${money(result.estimate.monthly_amount)} a month` : "";
      const est = el("p", null, { class: "estimate" });
      est.append(el("strong", `${result.estimate.label}${amount ? ": " : ""}`), document.createTextNode(amount || result.estimate.text || ""));
      if (amount && result.estimate.text) est.append(el("span", result.estimate.text, { class: "small muted estimate-how" }));
      if (result.estimate.how) est.append(el("span", result.estimate.how, { class: "small muted estimate-how" }));
      if (safeHref(primarySource?.url)) {
        const srcLine = el("span", "Official source: ", { class: "small muted estimate-how" });
        srcLine.append(safeLink(primarySource.title, primarySource.url, { target: "_blank" }));
        est.append(srcLine);
      }
      card.append(est);
    } else if (safeHref(primarySource?.url)) {
      const srcLine = el("p", "Official limit source: ", { class: "small muted" });
      srcLine.append(safeLink(primarySource.title, primarySource.url, { target: "_blank" }));
      card.append(srcLine);
    }
    if (result.next_steps?.length) {
      const next = el("ul", null, { class: "next" });
      for (const step of result.next_steps) { const li = el("li"); li.append(safeLink(step.text, step.url)); next.append(li); }
      card.append(el("p", "Next steps", { class: "label" }), next);
    }
    for (const line of result.unverified || []) card.append(el("p", `Not yet verified: ${line}`, { class: "todo" }));
    const details = el("details");
    details.append(el("summary", "Rules, sources and what was shared"));
    const period = result.rules_period;
    if (period) details.append(el("p", `Rules used: ${period.name}${period.effective_from ? `, ${period.effective_from} to ${period.effective_to || "until replaced"}` : ""}.`));
    details.append(el("p", `Shared with ${program.host}: ${Object.entries(shared).map(([k, v]) => `${FIELD_LABELS[k] || k} = ${showValue(k, v)}`).join("; ")}.`));
    const src = el("ul");
    for (const s of result.sources || []) { const li = el("li"); li.append(safeLink(s.title, s.url), document.createTextNode(` (effective: ${s.effective})`)); src.append(li); }
    details.append(src);
    for (const n of result.notes || []) details.append(el("p", n, { class: "small muted" }));
    card.append(details, el("p", result.disclaimer, { class: "small muted" }));
    return card;
  }

  static storesOffer(program, context, bridgeUrl, brand, seq) {
    const box = el("div", null, { class: "stores" });
    if (!context.zip) {
      box.append(el("p", "Add a ZIP code to the form to see stores that take SNAP nearby.", { class: "empty-state" }));
      return box;
    }
    const storesTo = { origin: new URL(program.base_url).origin, network: program.network, agent: program.front_man, url: program.network_url };
    const storesOffered = shareFor(context, program.share.find_snap_stores, null);
    Switchboard.consentCard(box, { id: `${program.id}-stores`, title: "Find stores that take SNAP near you?", host: program.host, purpose: "look up SNAP stores in your ZIP code from USDA's public retailer data", sends: storesOffered }).then(async (decision) => {
      if (Switchboard.stale(seq)) return;
      Switchboard.note(program.host, "find_snap_stores (then USDA retailer data)", decision === "allow" ? "allowed" : "skipped");
      Switchboard.activity.consent({ peer: `${program.id}-stores`, label: "SNAP store lookup (USDA data)", to: storesTo, decision: decision === "allow" ? "allowed" : "skipped", offered: storesOffered });
      if (decision !== "allow") return;
      if (Switchboard.stale(seq)) return;
      const status = el("p", "Looking up stores…", { class: "status-loading", role: "status" });
      box.append(status);
      const client = new ActionBridgeClient(bridgeUrl, brand);
      const storeArgs = { zip: context.zip, limit: 8 };
      const requestId = crypto.randomUUID();
      const callKey = `stores:${program.id}`;
      const callStart = performance.now();
      Switchboard.activity.beginCall({
        key: callKey, peer: `${program.id}-stores`, label: "SNAP store lookup (USDA data)", to: storesTo, action: "find_snap_stores",
        request: { type: "execute", name: "find_snap_stores", args: storeArgs, requestId, bridge: bridgeUrl },
        shared: storeArgs, withheld: withheldFrom(context, storeArgs),
      });
      try {
        await client.connect();
        const found = await client.request("execute", { name: "find_snap_stores", args: storeArgs, requestId });
        if (Switchboard.stale(seq)) return;
        if (!found.ok) throw new Error(found.reason);
        if (!Number.isFinite(Number(found.total_in_zip)) || !Array.isArray(found.stores)) throw new Error("The store lookup returned an unusable answer.");
        Switchboard.activity.endCall(callKey, {
          response: found,
          answer: `${found.total_in_zip} stores take SNAP in ${found.zip}`,
          durationMs: performance.now() - callStart,
          extra: found.source ? { downstream: `${program.label} read ${found.source.title} on its own site (${found.source.url}).` } : {},
        });
        status.remove();
        const card = el("article", null, { class: "card info", id: "stores-card" });
        card.append(el("p", "From USDA, live", { class: "chip info" }), el("h3", `${found.total_in_zip} stores take SNAP in ${found.zip}`));
        const list = el("ul");
        for (const s of found.stores) list.append(el("li", `${s.name}: ${s.address} (${s.type})`));
        card.append(list, el("p", found.note, { class: "small muted" }));
        box.append(card);
      } catch (error) {
        if (Switchboard.stale(seq)) return;
        status.remove();
        box.append(Switchboard.errorCard(`Could not look up stores: ${error.message}`));
        Switchboard.activity.endCall(callKey, { response: { error: error.message }, answer: `Could not look up stores: ${error.message}`, status: "error", durationMs: performance.now() - callStart });
      } finally { client.dispose(); }
    });
    return box;
  }

  /** One line for the activity panel, built from the program's own answer. */
  static answerText(result) {
    let label = (STATUS[result.status] || STATUS.cannot_tell).label;
    if ((result.headline || "").toLowerCase().startsWith(label.toLowerCase())) label = "";
    const amount = result.estimate?.monthly_amount;
    return `${label ? `${label}: ` : ""}${result.headline}${typeof amount === "number" && !/\$/.test(result.headline) ? ` (about ${money(amount)} a month)` : ""}`;
  }

  /** Plain-language plan from the results so far. No new math: it only orders results. */
  static planLines() {
    const lines = [];
    const checked = Switchboard.programs.map((p) => ({ p, r: Switchboard.results.get(p.id) })).filter(({ r }) => r?.result);
    const yes = checked.filter(({ r }) => ["likely_eligible", "may_be_eligible"].includes(r.result.status));
    if (yes.length) {
      lines.push(`You may qualify for ${yes.length} of ${Switchboard.programs.length} programs: ${yes.map(({ p, r }) => (typeof r.result.estimate?.monthly_amount === "number" ? `${p.short} (about ${money(r.result.estimate.monthly_amount)} a month)` : p.short)).join(", ")}.`);
    } else if (checked.length) {
      lines.push("From the answers given, none of the programs checked look likely. Rules have exceptions, so you can still apply.");
    }
    const snap = checked.find(({ p }) => p.id === "snap-fl");
    if (snap && ["likely_eligible", "may_be_eligible"].includes(snap.r.result.status)) {
      const chained = checked.filter(({ p, r }) => p.id !== "snap-fl" && (r.result.counts_as_eligible_through || []).includes("snap"));
      const helps = chained.filter(({ r }) => r.result.status !== "likely_eligible");
      lines.push(`Apply for SNAP first. ${chained.length ? `Once you get it, ${chained.map(({ p }) => p.short).join(", ")} ${chained.length === 1 ? "counts" : "count"} you as income-eligible under ${chained.length === 1 ? "its" : "their"} own published rules.` : ""}${helps.length ? ` That matters most for ${helps.map(({ p }) => p.short).join(", ")}, where your income alone is over the limit.` : ""}`.trim());
    }
    if (Switchboard.poverty) lines.push(`Your income is about ${Switchboard.poverty.percent_of_guideline}% of the ${Switchboard.poverty.year} federal poverty guideline for your household size.`);
    return lines;
  }

  static renderPlan() {
    const plan = document.querySelector("#plan");
    const lines = Switchboard.planLines();
    if (!lines.length) return;
    plan.replaceChildren(el("h3", "Your plan"), ...lines.map((l) => el("p", l)));
  }
}

if (typeof window !== "undefined" && document.querySelector("#intake")) {
  Switchboard.init().catch((error) => {
    document.querySelector("#form-error").textContent = "The program directory could not load. Please reload the page.";
    console.error(error);
  });
}
