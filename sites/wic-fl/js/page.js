// Renders this program's public page from rules.json, so the page, the assistant and
// other agent sites all read the same numbers. Works without the assistant.
import { Program } from "./program.js";
import { siteRules } from "./actions-common.js";
import { rulesSummary, todayIso, money, bySize } from "./screener-kit.js";

const LABELS = {
  income_limit: "Gross monthly income limit",
  income_limit_annual: "Gross yearly income limit",
  florida_gross_limit_200: "Florida gross monthly limit (200% of poverty)",
  gross_limit_130: "Federal gross monthly limit (130%)",
  net_limit_100: "Net monthly limit (100%)",
  max_allotment: "Maximum monthly benefit",
  standard_deduction: "Standard deduction",
};

function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

function safeHref(value) {
  try {
    const url = new URL(value, location.href);
    if (url.username || url.password) return null;
    if (url.protocol === "https:") return url.href;
    if (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)) return url.href;
  } catch { /* ignore */ }
  return null;
}

function safeLink(text, href, extra = {}) {
  const safe = safeHref(href);
  if (!safe) return document.createTextNode(text);
  return el("a", text, { href: safe, rel: "noopener noreferrer", ...extra });
}

function renderLimits(period, container) {
  const keys = Object.keys(LABELS).filter((k) => period[k]?.by_size);
  const table = el("table");
  const head = el("tr");
  head.append(el("th", "Household size", { scope: "col" }));
  for (const k of keys) head.append(el("th", LABELS[k], { scope: "col" }));
  table.append(el("thead"));
  table.tHead.append(head);
  const body = el("tbody");
  for (let size = 1; size <= 8; size += 1) {
    const row = el("tr");
    row.append(el("th", String(size), { scope: "row" }));
    for (const k of keys) {
      const value = bySize(period[k], size);
      row.append(el("td", value === null ? "Ask the agency" : money(value)));
    }
    body.append(row);
  }
  const more = el("tr");
  more.append(el("th", "Each extra person", { scope: "row" }));
  for (const k of keys) more.append(el("td", typeof period[k].each_additional === "number" ? `+ ${money(period[k].each_additional)}` : "Ask the agency"));
  body.append(more);
  table.append(body);
  container.replaceChildren(table);
}

async function render() {
  const rules = await siteRules();
  const summary = rulesSummary(rules, todayIso());
  document.querySelector("#who").textContent = summary.who_it_is_for;
  const period = summary.current_period;
  const periodLine = document.querySelector("#period");
  periodLine.classList.remove("status-loading");
  if (!period) {
    periodLine.classList.add("todo");
    periodLine.textContent = `No rules on file cover ${summary.as_of}. This site will not screen until rules.json is updated.`;
    document.querySelector("#limits").replaceChildren(Object.assign(document.createElement("p"), { className: "empty-state", textContent: "No income limits can be shown until the rules file is updated." }));
  } else {
    const range = [period.effective_from, period.effective_to].filter(Boolean).join(" to ");
    periodLine.textContent = `${period.name}${range ? `, in effect ${range}` : ""}. ${period[Object.keys(LABELS).find((k) => period[k]?.basis)]?.basis || ""}`;
    renderLimits(period, document.querySelector("#limits"));
    if (period.benefit) {
      const b = document.querySelector("#benefit");
      b.replaceChildren(document.createTextNode(`${period.benefit.label}: ${period.benefit.text} `));
      if (summary.sources?.[0]?.url) b.append(safeLink("(Official source)", summary.sources[0].url, { target: "_blank" }));
    }
  }
  const unverified = document.querySelector("#unverified");
  for (const line of summary.unverified) unverified.append(el("p", `Not yet verified: ${line}`, { class: "todo" }));
  const next = document.querySelector("#next");
  for (const step of summary.next_steps) {
    const li = el("li");
    li.append(safeLink(step.text, step.url));
    next.append(li);
  }
  const notes = document.querySelector("#notes");
  for (const note of summary.notes) notes.append(el("li", note));
  const sources = document.querySelector("#sources");
  for (const source of summary.sources) {
    const li = el("li");
    li.append(safeLink(source.title, source.url), document.createTextNode(` Effective: ${source.effective}. Checked ${source.checked}.`));
    sources.append(li);
  }
  document.querySelector("#accepts").textContent = Object.entries(Program.accepts).map(([action, fields]) => `${action}: ${fields.join(", ")}`).join("; ");
  const manifest = await (await fetch(new URL("../agent-manifest.json", import.meta.url))).json();
  document.querySelector("#network-url").textContent = new URL(manifest.networks[0].name, new URL("../", import.meta.url)).href;
}

render().catch((error) => {
  const periodLine = document.querySelector("#period");
  periodLine.classList.remove("status-loading");
  periodLine.classList.add("error-text");
  periodLine.textContent = "The rules could not load. Please try again later.";
  document.querySelector("#limits").replaceChildren(Object.assign(document.createElement("p"), { className: "empty-state", textContent: "The income limits table could not be shown." }));
  console.error(error);
});
