// Live "Agent activity" panel on the navigator.
// It records what really happened in this tab: the destinations the navigator offered a
// consent card for, each consent decision, each call (to a program site's action bridge,
// to the HHS poverty guidelines API) and its timing, the fields actually sent and the
// household fields withheld, and the answer that came back. It also listens to the spec
// runtime's trace, so when the chat assistant on this page calls a program network, that
// call shows up too. Nothing here is canned: every row comes from a real event.
// It records; it never sends anything and never changes a result.

const FIELD_WORDS = {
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
  limit: "How many stores",
};
const BENEFIT_WORDS = { snap: "SNAP", medicaid: "Medicaid", ssi: "SSI", tanf: "TANF", public_housing: "Public housing", veterans_pension: "Veterans Pension" };
const MONEY = new Set(["monthly_gross_income", "monthly_earned_income", "monthly_dependent_care", "monthly_medical_costs_elderly_disabled", "monthly_housing_cost"]);
const STORE_KEY = "sns-agent-panel";

function h(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/**
 * A <code> for a URL or name. It offers line breaks after "/", ".", ":" and "_", but never
 * inside "://", so on a narrow screen a long URL wraps at its pieces instead of mid-word.
 */
function codeText(text) {
  const code = document.createElement("code");
  const str = String(text);
  let chunk = "";
  for (let i = 0; i < str.length; i++) {
    chunk += str[i];
    const next = str[i + 1];
    if (next === undefined) break;
    const inScheme = str[i] === ":" && next === "/" || str[i] === "/" && str[i - 1] === ":";
    if ("/.:_".includes(str[i]) && !inScheme) {
      code.append(document.createTextNode(chunk));
      code.append(document.createElement("wbr"));
      chunk = "";
    }
  }
  if (chunk) code.append(document.createTextNode(chunk));
  return code;
}

function show(key, value) {
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.length ? value.map((v) => BENEFIT_WORDS[v] || v).join(", ") : "None";
  if (MONEY.has(key) && typeof value === "number") return `$${value.toLocaleString("en-US")}`;
  if (value === null || value === undefined || value === "") return "(empty)";
  return String(value);
}

const secs = (ms) => `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)} s`;
const clock = (wall) => new Date(wall).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

/**
 * Which household fields were not sent, and which values of a sent list field were dropped.
 * Names and dropped list values only; the withheld scalar values are never copied here.
 */
export function withheldFrom(context, sent) {
  const out = [];
  for (const [key, value] of Object.entries(context || {})) {
    if (!Object.hasOwn(sent || {}, key)) { out.push({ field: key }); continue; }
    if (Array.isArray(value) && Array.isArray(sent[key])) {
      const dropped = value.filter((v) => !sent[key].includes(v));
      if (dropped.length) out.push({ field: key, values: dropped });
    }
  }
  return out;
}

export class ActivityPanel {
  constructor() {
    this.entries = [];
    this.calls = new Map(); // key -> entry, for calls still running
    this.runStart = null;
    this.runNumber = 0;
    this.navigator = { network: null, agent: null, origin: typeof location !== "undefined" ? location.origin : "" };
    this.runtimeSeen = new Set();
    this.seq = 0;
  }

  mount() {
    this.root = document.querySelector("#agent-panel");
    this.list = document.querySelector("#agent-timeline");
    this.count = document.querySelector("#agent-panel-count");
    this.toggle = document.querySelector("#agent-panel-toggle");
    if (!this.root || !this.list) return;
    let hidden = false;
    try { hidden = sessionStorage.getItem(STORE_KEY) === "hidden"; } catch { /* storage blocked */ }
    this.setHidden(hidden);
    this.toggle?.addEventListener("click", () => {
      const nowHidden = !this.root.hidden;
      this.setHidden(nowHidden);
      try { sessionStorage.setItem(STORE_KEY, nowHidden ? "hidden" : "shown"); } catch { /* ignore */ }
    });
    this.render();
    this.watchRuntime();
  }

  setHidden(hidden) {
    this.root.hidden = hidden;
    document.querySelector("#page-layout")?.classList.toggle("panel-hidden", hidden);
    if (this.toggle) {
      this.toggle.setAttribute("aria-pressed", String(!hidden));
      this.toggle.textContent = hidden ? "Show agent activity" : "Hide agent activity";
    }
  }

  /** A new check started. Earlier runs stay below, marked with their run number. */
  startRun(navigatorIdentity, destinations) {
    this.runNumber += 1;
    this.runStart = performance.now();
    this.navigator = { ...this.navigator, ...navigatorIdentity };
    this.add({
      kind: "plan",
      peer: "navigator",
      title: "Navigator plans the checks",
      destinations,
    });
  }

  reset() {
    this.entries = [];
    this.calls.clear();
    this.runStart = null;
    this.runNumber = 0;
    this.render();
  }

  add(entry) {
    const now = performance.now();
    const full = {
      seq: ++this.seq,
      run: this.runNumber,
      at: this.runStart === null ? 0 : now - this.runStart,
      wall: Date.now(),
      contacted: false,
      ...entry,
    };
    this.entries.push(full);
    this.render();
    return full;
  }

  /** The visitor answered a consent card. Recorded for allowed and skipped alike. */
  consent({ peer, label, to, decision, offered, channel }) {
    return this.add({ kind: "consent", peer, label, to, consent: decision, offered, channel });
  }

  /** A peer site's agent-manifest.json was fetched over CORS and verified. */
  discover({ peer, label, manifestUrl, manifest, networkDoc = null, durationMs, status = "ok", error = null, channel }) {
    const net = manifest?.networks?.[0];
    const origin = manifestUrl ? new URL(manifestUrl).origin : "";
    return this.add({
      kind: "discover",
      peer,
      label: label || manifest?.brand || origin,
      to: { origin, network: net?.name, agent: net?.front_man, url: manifestUrl },
      manifest,
      networkDoc,
      durationMs,
      status,
      error,
      channel,
      contacted: true,
    });
  }

  /** A call started. Returns the entry; finish it with endCall. */
  beginCall({ key, peer, label, to, action, request, shared, withheld, channel }) {
    const entry = this.add({
      kind: "call", peer, label, to, action, request, shared, withheld, channel,
      contacted: true, status: "running", startedAt: performance.now(),
    });
    this.calls.set(key, entry);
    return entry;
  }

  endCall(key, { request, response, answer, status = "ok", durationMs, extra } = {}) {
    const entry = this.calls.get(key);
    if (!entry) return null;
    this.calls.delete(key);
    entry.durationMs = durationMs ?? performance.now() - entry.startedAt;
    if (request !== undefined) entry.request = request;
    entry.response = response;
    entry.answer = answer;
    entry.status = status;
    if (extra) Object.assign(entry, extra);
    this.render();
    return entry;
  }

  // --- the chat assistant's own peer calls, from the spec runtime's trace -------
  watchRuntime() {
    const attach = () => {
      const trace = window.__nsweb?.trace;
      if (!trace) return false;
      trace.addEventListener("event", (event) => this.onTrace(event.detail));
      return true;
    };
    if (attach()) return;
    const timer = setInterval(() => { if (attach()) clearInterval(timer); }, 300);
    setTimeout(() => clearInterval(timer), 30000);
  }

  onTrace(ev) {
    if (!ev || this.runtimeSeen.has(`${ev.id}:${ev.phase}`)) return;
    this.runtimeSeen.add(`${ev.id}:${ev.phase}`);
    const peerOf = (host) => {
      const program = (this.programs || []).find((p) => p.host === host);
      return program ? { peer: program.id, label: program.label, network: program.network, agent: program.front_man, url: program.network_url } : { peer: host, label: host };
    };
    if (ev.kind === "remote_call" && ev.phase === "start") {
      const to = peerOf(ev.peerOrigin);
      this.beginCall({
        key: `rt:${ev.id}`, peer: to.peer, label: to.label, channel: "assistant",
        to: { origin: ev.peerOrigin, network: ev.network || to.network, agent: to.agent, url: to.url },
        action: "peer network call (assistant chat)",
        request: ev.requestPayload,
        shared: null,
        withheld: null,
      });
      const started = this.calls.get(`rt:${ev.id}`);
      if (started) started.slyDataKeys = ev.requestPayload?.sly_data ? Object.keys(ev.requestPayload.sly_data) : [];
    } else if (ev.kind === "remote_call" && (ev.phase === "end" || ev.status === "error")) {
      this.endCall(`rt:${ev.id}`, { response: ev.responsePreview ?? ev.error ?? null, answer: typeof ev.responsePreview === "string" ? ev.responsePreview : null, status: ev.status === "error" ? "error" : "ok", durationMs: ev.durationMs });
    } else if (ev.kind === "consent" && ev.decision === "declined") {
      const to = peerOf(ev.peerOrigin);
      this.add({ kind: "consent", peer: to.peer, label: to.label, channel: "assistant", to: { origin: ev.peerOrigin, network: to.network, agent: to.agent, url: to.url }, consent: "declined" });
    }
  }

  // --- rendering ---------------------------------------------------------------
  render() {
    if (!this.list) return;
    const open = new Set([...this.list.querySelectorAll("details[open]")].map((d) => d.dataset.key));
    this.list.replaceChildren();
    if (!this.entries.length) this.list.append(this.renderEmpty());
    for (const entry of this.entries) this.list.append(this.renderEntry(entry, open));
    const calls = this.entries.filter((e) => e.kind === "call" && e.contacted).length;
    if (this.count) this.count.textContent = this.entries.length ? `${calls} call${calls === 1 ? "" : "s"} made` : "";
  }

  /** Before a check: which agents this navigator will offer to call, from programs.json. */
  renderEmpty() {
    const li = h("li", null, { class: "agent-empty" });
    li.append(h("p", "Nothing has run yet. Fill in the form and press “Check my programs”. Each step appears here as it happens.", { class: "small" }));
    const programs = this.programs || [];
    if (!programs.length) return li;
    li.append(h("p", "Destinations this navigator will offer to call, each only after you allow it:", { class: "agent-label" }));
    const ul = h("ul", null, { class: "agent-destinations" });
    if (this.hhsOrigin) {
      const item = h("li");
      item.append(h("strong", "HHS poverty guidelines (live data)"), document.createTextNode(" · "), codeText(this.hhsOrigin));
      ul.append(item);
    }
    for (const p of programs) {
      const item = h("li");
      item.append(h("strong", p.label));
      if (p.network_url || p.base_url) item.append(document.createTextNode(" · "), codeText(p.network_url || p.base_url));
      if (p.network) item.append(document.createTextNode(" · network "), codeText(p.network));
      if (p.front_man) item.append(document.createTextNode(" · agent "), codeText(p.front_man));
      ul.append(item);
    }
    li.append(ul);
    return li;
  }

  renderEntry(entry, open) {
    const li = h("li", null, {
      class: `agent-step kind-${entry.kind}${entry.status === "error" ? " is-error" : ""}${entry.status === "running" ? " is-running" : ""}`,
      "data-kind": entry.kind,
      "data-peer": entry.peer,
      "data-contacted": entry.contacted ? "yes" : "no",
      "data-run": entry.run,
    });
    if (entry.consent) li.setAttribute("data-consent", entry.consent);
    if (entry.channel) li.setAttribute("data-channel", entry.channel);

    const meta = h("p", null, { class: "agent-meta" });
    meta.append(h("span", `+${secs(entry.at)}`, { class: "agent-offset" }));
    meta.append(h("span", clock(entry.wall)));
    if (entry.run > 1 || this.runNumber > 1) meta.append(h("span", `Check ${entry.run}`));
    if (entry.channel === "assistant") meta.append(h("span", "Assistant chat", { class: "chip info" }));
    if (entry.channel === "interop") meta.append(h("span", "External peer", { class: "chip info" }));
    li.append(meta);

    if (entry.kind === "plan") {
      li.append(h("h4", entry.title));
      const who = h("p", null, { class: "agent-who" });
      who.append(codeText(this.navigator.agent || "navigator front agent"), document.createTextNode(" on "), codeText(`${this.navigator.origin}/${this.navigator.network || ""}`));
      li.append(who);
      li.append(h("p", "It will offer one permission card per destination below. Nothing is sent before the visitor allows it.", { class: "small" }));
      const ul = h("ul", null, { class: "agent-destinations" });
      for (const d of entry.destinations || []) {
        const item = h("li");
        item.append(h("strong", d.label));
        if (d.url || d.origin) item.append(document.createTextNode(" · "), codeText(d.url || d.origin));
        if (d.network) item.append(document.createTextNode(` · network `), codeText(d.network));
        if (d.agent) item.append(document.createTextNode(` · agent `), codeText(d.agent));
        ul.append(item);
      }
      li.append(ul);
      return li;
    }

    if (entry.kind === "discover") {
      li.append(h("h4", `Manifest discovered: ${entry.label}`));
      const where = h("dl", null, { class: "agent-where" });
      const row = (dt, dd) => { if (!dd) return; const cell = h("dd"); cell.append(codeText(dd)); where.append(h("dt", dt), cell); };
      row("Manifest URL", entry.to?.url);
      row("Network", entry.to?.network);
      row("Front agent", entry.to?.agent);
      if (entry.manifest?.peer_policy?.mode) row("Peer policy", entry.manifest.peer_policy.mode);
      if (entry.manifest?.actions?.agentTools?.length) row("Shared actions", entry.manifest.actions.agentTools.join(", "));
      li.append(where);
      const statusLine = h("p", null, { class: "agent-action" });
      statusLine.append(h("span", "Discovery", { class: "agent-label" }), h("code", entry.status === "error" ? "CORS / fetch failed" : "GET agent-manifest.json (CORS)"));
      if (typeof entry.durationMs === "number") statusLine.append(h("span", `took ${entry.durationMs < 1000 ? `${Math.round(entry.durationMs)} ms` : secs(entry.durationMs)}`, { class: "agent-duration" }));
      li.append(statusLine);
      if (entry.error) li.append(h("p", entry.error, { class: "small error-text" }));
      if (entry.manifest) {
        const details = h("details", null, { "data-key": `raw-${entry.seq}` });
        if (open.has(`raw-${entry.seq}`)) details.open = true;
        details.append(h("summary", "Raw agent-manifest.json"), h("pre", JSON.stringify(entry.manifest, null, 2), { tabindex: "0" }));
        li.append(details);
      }
      return li;
    }

    const from = this.navigator.agent || "navigator";
    const toName = entry.to?.agent || entry.label || entry.to?.origin || "";
    li.append(h("h4", entry.kind === "consent" ? `Consent: ${entry.label}` : `${from} → ${toName}`));

    const where = h("dl", null, { class: "agent-where" });
    const row = (dt, dd) => {
      if (!dd) return;
      const cell = h("dd");
      cell.append(codeText(dd));
      where.append(h("dt", dt), cell);
    };
    row("Peer origin", entry.to?.origin);
    row("Network", entry.to?.network);
    row("Agent", entry.to?.agent);
    if (entry.to?.url && entry.to.url !== entry.to.origin) row("Network URL", entry.to.url);
    if (where.children.length) li.append(where);

    if (entry.kind === "consent") {
      const words = { allowed: "Allowed by the visitor", skipped: "Skipped by the visitor: not contacted", declined: "Declined by the visitor" };
      li.append(h("p", words[entry.consent] || entry.consent, { class: `agent-decision ${entry.consent}` }));
      if (entry.consent !== "allowed" && entry.offered) {
        li.append(h("p", `The card offered to share: ${Object.keys(entry.offered).map((k) => FIELD_WORDS[k] || k).join(", ") || "nothing"}. None of it was sent.`, { class: "small muted" }));
      }
      return li;
    }

    // call
    const line = h("p", null, { class: "agent-action" });
    line.append(h("span", "Action", { class: "agent-label" }), h("code", entry.action || ""));
    if (entry.status === "running") line.append(h("span", "running…", { class: "chip ask" }));
    else if (entry.status === "error") line.append(h("span", "failed", { class: "chip no" }));
    if (typeof entry.durationMs === "number") line.append(h("span", `took ${entry.durationMs < 1000 ? `${Math.round(entry.durationMs)} ms` : secs(entry.durationMs)}`, { class: "agent-duration" }));
    li.append(line);

    if (entry.to?.origin && this.navigator.origin && entry.to.origin !== this.navigator.origin) {
      const boundary = h("p", null, { class: "agent-boundary small" });
      const sharedCount = entry.shared ? Object.keys(entry.shared).length : 0;
      const withheldCount = entry.withheld ? entry.withheld.length : 0;
      const slySummary = entry.slyDataKeys?.length
        ? `sly_data keys: ${entry.slyDataKeys.join(", ")} (redacted)`
        : "sly_data: deny-by-default ([]) — 0 private fields forwarded";
      boundary.append(
        h("span", "Cross-origin boundary", { class: "agent-label" }),
        document.createTextNode(`${this.navigator.origin} → ${entry.to.origin} · ${slySummary}${entry.shared ? ` · ${sharedCount} shared, ${withheldCount} withheld` : ""}`),
      );
      li.append(boundary);
    }

    if (entry.shared) {
      const box = h("div", null, { class: "agent-fields", "data-role": "shared" });
      box.append(h("p", "Shared", { class: "agent-label" }));
      const dl = h("dl");
      const keys = Object.keys(entry.shared);
      for (const k of keys) dl.append(h("dt", FIELD_WORDS[k] || k), h("dd", show(k, entry.shared[k])));
      if (!keys.length) dl.append(h("dd", "Nothing"));
      box.append(dl);
      li.append(box);
    }
    if (entry.withheld) {
      const box = h("div", null, { class: "agent-fields", "data-role": "withheld" });
      box.append(h("p", "Withheld (stayed in this tab)", { class: "agent-label" }));
      const ul = h("ul");
      for (const w of entry.withheld) {
        const name = FIELD_WORDS[w.field] || w.field;
        ul.append(h("li", w.values ? `${name}: ${w.values.map((v) => BENEFIT_WORDS[v] || v).join(", ")} not sent` : name));
      }
      if (!entry.withheld.length) ul.append(h("li", "Nothing withheld"));
      box.append(ul);
      li.append(box);
    }
    if (entry.slyDataKeys) {
      li.append(h("p", entry.slyDataKeys.length ? `sly_data keys in the request (values redacted by the runtime): ${entry.slyDataKeys.join(", ")}` : "No sly_data in the request.", { class: "small muted" }));
    }

    if (entry.answer) {
      const a = h("p", null, { class: "agent-answer" });
      a.append(h("span", "Answer", { class: "agent-label" }), document.createTextNode(entry.answer));
      li.append(a);
    }
    if (entry.downstream) {
      const d = h("p", null, { class: "agent-downstream small" });
      d.append(h("span", "Live data", { class: "agent-label" }), document.createTextNode(entry.downstream));
      li.append(d);
    }

    if (entry.request !== undefined || entry.response !== undefined) {
      const details = h("details", null, { "data-key": `raw-${entry.seq}` });
      if (open.has(`raw-${entry.seq}`)) details.open = true;
      details.append(h("summary", "Raw request and response"));
      const pre = h("pre", JSON.stringify({ request: entry.request ?? null, response: entry.response ?? null }, null, 2), { tabindex: "0" });
      details.append(pre);
      li.append(details);
    }
    return li;
  }
}
