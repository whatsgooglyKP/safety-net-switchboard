// External Open Agentic Web (MVP Profile 0.3) peer inspector & consent-gated caller.
// Lets a visitor or judge enter any agentic site URL, fetches its agent-manifest.json and
// resolved network JSON over CORS (credentials: "omit"), displays its agents, sly_data
// allow rules and declared actions, and—when it exposes a compatible read-only action
// bridge—lets the visitor explicitly consent to call it, logging every step in the live
// Agent Activity panel. No mocks, no silent contact.
import { ActionBridgeClient } from "../runtime/action-transport.js";
import { withheldFrom } from "./activity-panel.js";
import { fetchJson, normalizePeerBase, sameOriginUrl } from "./guards.js";
import { filterFields } from "./screener-kit.js";

function el(tag, text, attrs = {}) {
  const node = document.createElement(tag);
  if (text !== undefined && text !== null) node.textContent = text;
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/** The built-in program whose origin matches an inspected site, if any. */
export function programForBase(programs, base) {
  let origin;
  try { origin = new URL(base).origin; } catch { return null; }
  return (programs || []).find((program) => {
    try { return new URL(program.base_url).origin === origin; } catch { return false; }
  }) || null;
}

/**
 * Household fields an inspected site may receive for check_eligibility.
 * Built-in programs use the navigator share policy, including list-value filters.
 * Other sites get only the fields they declare, never the ZIP code.
 */
export function interopCheckArgs(context, accepted, program = null) {
  if (!context || !Array.isArray(accepted) || !accepted.length) return {};
  if (program?.share?.check_eligibility) {
    const allow = {};
    for (const [key, rule] of Object.entries(program.share.check_eligibility)) {
      if (accepted.includes(key)) allow[key] = rule;
    }
    return filterFields(context, allow);
  }
  const args = {};
  for (const key of accepted) {
    if (key === "zip" || key === "as_of") continue;
    if (!Object.hasOwn(context, key) || context[key] === undefined || context[key] === null || context[key] === "") continue;
    args[key] = context[key];
  }
  return args;
}

export class PeerInspector {
  constructor({ activity, getContext, programs }) {
    this.activity = activity;
    this.getContext = getContext;
    this.programs = programs || [];
  }

  mount() {
    this.form = document.querySelector("#interop-form");
    this.input = document.querySelector("#interop-url");
    this.result = document.querySelector("#interop-result");
    this.quick = document.querySelector("#interop-quick");
    this.expose = document.querySelector("#interop-expose-list");
    if (!this.form || !this.input || !this.result) return;

    if (this.quick) {
      this.quick.replaceChildren();
      for (const p of this.programs) {
        const btn = el("button", p.short, { type: "button", class: "interop-chip", "data-peer-url": p.base_url });
        btn.addEventListener("click", () => {
          this.input.value = p.base_url;
          this.inspect(p.base_url);
        });
        this.quick.append(btn);
      }
    }

    if (this.expose) {
      this.expose.replaceChildren();
      const navOrigin = typeof location !== "undefined" ? location.origin : "";
      const rows = [
        { label: "Navigator (2-agent network)", manifest: `${navOrigin}/agent-manifest.json`, network: `${navOrigin}/safety_net_navigator` },
        ...this.programs.map((p) => ({ label: p.label, manifest: `${p.base_url}/agent-manifest.json`, network: p.network_url })),
      ];
      for (const r of rows) {
        const li = el("li");
        li.append(el("strong", `${r.label}: `), el("a", "agent-manifest.json", { href: r.manifest, rel: "noopener noreferrer", target: "_blank" }), document.createTextNode(" · network "), el("code", r.network));
        this.expose.append(li);
      }
    }

    this.form.addEventListener("submit", (event) => {
      event.preventDefault();
      this.inspect(this.input.value);
    });
  }

  async inspect(rawUrl) {
    this.result.replaceChildren(el("p", "Fetching agent-manifest.json over CORS…", { class: "status-loading", role: "status" }));
    let base;
    try { base = normalizePeerBase(rawUrl); } catch (error) {
      this.result.replaceChildren(el("p", error.message, { class: "error-text", role: "alert" }));
      return;
    }
    const manifestUrl = sameOriginUrl(base, "agent-manifest.json");
    const peerOrigin = new URL(base).origin;
    const t0 = performance.now();
    let manifest;
    try {
      manifest = await fetchJson(manifestUrl);
    } catch (error) {
      const dur = performance.now() - t0;
      this.activity.discover({ peer: `ext:${peerOrigin}`, label: peerOrigin, manifestUrl, manifest: null, durationMs: dur, status: "error", error: error.message, channel: "interop" });
      this.result.replaceChildren(el("p", `Could not fetch ${manifestUrl} over CORS: ${error.message}`, { class: "error-text", role: "alert" }));
      return;
    }

    // Also try to fetch the first declared network JSON over CORS to inspect internal agents & sly_data rules.
    const firstNet = manifest.networks?.[0];
    let networkDoc = null;
    if (firstNet?.hocon) {
      try {
        const netUrl = sameOriginUrl(base, firstNet.hocon);
        networkDoc = await fetchJson(netUrl);
      } catch { /* optional network inspection; off-origin files are ignored */ }
    }

    const dur = performance.now() - t0;
    this.activity.discover({
      peer: `ext:${peerOrigin}`,
      label: manifest.brand || peerOrigin,
      manifestUrl,
      manifest,
      networkDoc,
      durationMs: dur,
      channel: "interop",
    });

    this.renderDiscovered({ base, peerOrigin, manifestUrl, manifest, networkDoc, durationMs: dur });
  }

  renderDiscovered({ base, peerOrigin, manifestUrl, manifest, networkDoc, durationMs }) {
    const card = el("article", null, { class: "card info interop-card", "data-interop-origin": peerOrigin });
    card.append(el("p", `Manifest loaded (${Math.round(durationMs)} ms)`, { class: "chip ok" }));
    card.append(el("h3", manifest.brand || peerOrigin));

    const dl = el("dl", null, { class: "agent-where" });
    const row = (k, v) => { if (v) dl.append(el("dt", k), el("dd", v)); };
    row("Origin", peerOrigin);
    row("Manifest", manifestUrl);
    if (manifest.networks?.length) {
      row("Networks", manifest.networks.map((n) => `${n.name} (front: ${n.front_man})`).join("; "));
    }
    if (manifest.peer_policy) row("Peer policy", `${manifest.peer_policy.mode}${manifest.allowed_peers?.length ? ` (${manifest.allowed_peers.length} allowed peers)` : " (no outbound peers)"}`);
    if (manifest.llm_router?.base_url) row("LLM router", `${manifest.llm_router.base_url} (BYOK: ${manifest.deployment?.direct_byok ? "yes" : "no"})`);
    if (manifest.actions?.agentTools?.length) row("Declared actions", manifest.actions.agentTools.join(", "));
    if (manifest.x_switchboard?.accepts) {
      row("Declared accepts", Object.entries(manifest.x_switchboard.accepts).map(([a, f]) => `${a}: ${f.join(", ")}`).join(" | "));
    }
    if (networkDoc?.tools?.length) {
      const agentSummary = networkDoc.tools.map((a) => {
        const down = a.allow?.to_downstream?.sly_data;
        const up = a.allow?.to_upstream?.sly_data;
        const sly = Array.isArray(down) && Array.isArray(up)
          ? (down.length === 0 && up.length === 0 ? "sly_data: deny-by-default ([])" : `sly_data: down=[${down.join(",")}] up=[${up.join(",")}]`)
          : "sly_data: unspecified";
        return `${a.name} (${sly})`;
      }).join("; ");
      row("Internal agents", agentSummary);
    }
    card.append(dl);

    // Compatible bridge calls (explicit consent required before any cross-origin bridge execution)
    if (manifest.actions?.bridge) {
      let bridgeUrl;
      try { bridgeUrl = sameOriginUrl(base, manifest.actions.bridge); } catch (error) {
        card.append(el("p", `This site's action bridge is not on its own origin, so this page will not call it. ${error.message}`, { class: "error-text", role: "alert" }));
        this.result.replaceChildren(card);
        return;
      }
      const tools = manifest.actions.agentTools || [];
      const callBox = el("div", null, { class: "interop-actions" });
      callBox.append(el("p", "Compatible read-only Action Bridge detected. Nothing runs until you allow a call:", { class: "small" }));
      const btns = el("div", null, { class: "card-actions" });

      if (tools.includes("get_program_rules")) {
        const b = el("button", "Allow & call get_program_rules (shares nothing)", { type: "button", class: "primary", "data-interop-call": "get_program_rules" });
        b.addEventListener("click", () => this.executeBridgeCall({ base, peerOrigin, bridgeUrl, manifest, action: "get_program_rules", args: {}, callBox }));
        btns.append(b);
      }
      if (tools.includes("check_eligibility")) {
        const b = el("button", "Review and allow check_eligibility", { type: "button", "data-interop-call": "check_eligibility" });
        b.addEventListener("click", () => {
          let ctx;
          try { ctx = this.getContext(); } catch (error) {
            callBox.append(el("p", `Could not read the form: ${error.message}`, { class: "error-text", role: "alert" }));
            return;
          }
          if (!ctx || !Number.isInteger(ctx.household_size) || ctx.household_size < 1) {
            callBox.append(el("p", "Fill in household size in the form first so check_eligibility has real inputs.", { class: "error-text", role: "alert" }));
            return;
          }
          if (!Number.isFinite(ctx.monthly_gross_income)) {
            callBox.append(el("p", "Fix the income answers on the form first so check_eligibility has real inputs.", { class: "error-text", role: "alert" }));
            return;
          }
          const accepted = Array.isArray(manifest.x_switchboard?.accepts?.check_eligibility)
            ? manifest.x_switchboard.accepts.check_eligibility
            : [];
          if (!accepted.length) {
            callBox.append(el("p", "This site does not declare which household fields it accepts, so this page will not send form answers.", { class: "error-text", role: "alert" }));
            return;
          }
          const args = interopCheckArgs(ctx, accepted, programForBase(this.programs, base));
          this.confirmShare({ peerOrigin, action: "check_eligibility", args, callBox }).then((allowed) => {
            if (allowed) this.executeBridgeCall({ base, peerOrigin, bridgeUrl, manifest, action: "check_eligibility", args, context: ctx, callBox });
          });
        });
        btns.append(b);
      }
      if (btns.children.length) {
        callBox.append(btns);
        card.append(callBox);
      }
    } else {
      card.append(el("p", "This site publishes a valid Open Agentic Web manifest with no cross-site Action Bridge; its network can be loaded through the browser runtime.", { class: "small muted" }));
    }

    const raw = el("details");
    raw.append(el("summary", "Raw agent-manifest.json"), el("pre", JSON.stringify(manifest, null, 2), { tabindex: "0" }));
    card.append(raw);
    this.result.replaceChildren(card);
  }

  confirmShare({ peerOrigin, action, args, callBox }) {
    const box = el("div", null, { class: "card consent", "data-interop-consent": action });
    box.append(el("p", "Permission needed", { class: "chip ask" }));
    box.append(el("h3", `Send form answers to ${peerOrigin}?`));
    box.append(el("p", `This will call ${action} on that site. It will receive only:`));
    const dl = el("dl", null, { class: "sends" });
    for (const [key, value] of Object.entries(args)) {
      dl.append(el("dt", key), el("dd", Array.isArray(value) ? value.join(", ") : String(value)));
    }
    if (!Object.keys(args).length) dl.append(el("dt", "Nothing"), el("dd", "No household fields"));
    box.append(dl);
    const actions = el("div", null, { class: "card-actions" });
    const allow = el("button", "Allow and send", { type: "button", class: "primary" });
    const skip = el("button", "Do not send", { type: "button" });
    actions.append(allow, skip);
    box.append(actions);
    callBox.append(box);
    allow.focus();
    return new Promise((resolve) => {
      const finish = (ok) => { box.remove(); resolve(ok); };
      allow.addEventListener("click", () => finish(true), { once: true });
      skip.addEventListener("click", () => finish(false), { once: true });
    });
  }

  async executeBridgeCall({ base, peerOrigin, bridgeUrl, manifest, action, args, context = null, callBox }) {
    const net = manifest.networks?.[0];
    const peerTo = { origin: peerOrigin, network: net?.name, agent: net?.front_man, url: net?.name ? `${base}/${net.name}` : base };
    const peerKey = `ext:${peerOrigin}`;
    this.activity.consent({ peer: peerKey, label: `${manifest.brand || peerOrigin} (${action})`, to: peerTo, decision: "allowed", offered: args, channel: "interop" });

    const status = el("p", `Calling ${action} on ${peerOrigin}…`, { class: "status-loading", role: "status" });
    callBox.append(status);
    const client = new ActionBridgeClient(bridgeUrl, manifest.brand);
    const requestId = crypto.randomUUID();
    const callKey = `interop:${peerOrigin}:${action}:${requestId}`;
    const t0 = performance.now();
    this.activity.beginCall({
      key: callKey, peer: peerKey, label: manifest.brand || peerOrigin, to: peerTo, action,
      request: { type: "execute", name: action, args, requestId, bridge: bridgeUrl },
      shared: args,
      withheld: context ? withheldFrom(context, args) : [],
      channel: "interop",
    });

    try {
      await client.connect();
      const catalog = await client.request("catalog");
      const entry = catalog.find((a) => a.name === action && a.effect === "read");
      if (!entry) throw new Error(`${peerOrigin} does not expose a read-only "${action}" action.`);
      const cleanArgs = {};
      for (const [k, v] of Object.entries(args)) {
        if (Object.hasOwn(entry.inputSchema?.properties || {}, k)) cleanArgs[k] = v;
      }
      const res = await client.request("execute", { name: action, args: cleanArgs, requestId });
      const dur = performance.now() - t0;
      const summary = res.headline
        ? `${res.status}: ${res.headline}`
        : (res.program ? `${res.program} (${res.current_period?.name || "rules loaded"})` : "Structured response received");
      this.activity.endCall(callKey, { response: res, answer: summary, durationMs: dur });
      status.remove();
      const out = el("div", null, { class: "interop-call-result", "data-interop-action": action });
      out.append(el("p", `Response from ${peerOrigin} (${Math.round(dur)} ms): ${summary}`, { class: "small" }));
      const det = el("details");
      det.append(el("summary", `Raw ${action} response`), el("pre", JSON.stringify(res, null, 2), { tabindex: "0" }));
      out.append(det);
      callBox.append(out);
    } catch (error) {
      const dur = performance.now() - t0;
      this.activity.endCall(callKey, { response: { error: error.message }, answer: `Failed: ${error.message}`, status: "error", durationMs: dur });
      status.remove();
      callBox.append(el("p", `Call failed: ${error.message}`, { class: "error-text", role: "alert" }));
    } finally {
      client.dispose();
    }
  }
}
