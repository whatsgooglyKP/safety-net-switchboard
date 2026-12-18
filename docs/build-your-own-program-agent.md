# Build Your Own Open Agentic Web Program Agent

Safety Net Switchboard ships a standalone, zero-dependency CLI (`program-kit/cli.mjs`) so any civic developer, state/county agency, or nonprofit can turn a small, cited `rules.json` file into a complete, **Worldwide Agentic Web (MVP Profile 0.3)** program-agent website in minutes—without writing JavaScript or touching the navigator's codebase.

## What the toolkit generates

From one `rules.json` file, `program-kit/cli.mjs build` emits a self-contained static site ready for Render, Cloudflare Pages, Netlify, GitHub Pages, or any HTTPS static host:

- `agent-manifest.json` — MVP Profile 0.3 site manifest declaring your agent network, accepted fields, and read-only actions.
- `<network>.hocon` & `<network>.network.json` — compiled by the upstream `build_network.mjs` with `sly_data` deny-by-default (`allow.to_downstream.sly_data: []`, `allow.to_upstream.sly_data: []`).
- `bridge/action-bridge.html` & `bridge/bridge-actions.js` — cross-origin read-only Action Bridge (`get_program_rules`, `check_eligibility`) so any Open Agentic Web navigator can call your program agent with user consent.
- `js/screener-kit.js` & `js/program.js` — deterministic, date-gated eligibility engine (fails closed outside effective dates; **no LLM does eligibility math**).
- `index.html`, `js/page.js`, `styles.css`, `runtime/` — accessible human-facing page with live rules table, direct official source links, unverified-value disclosures, and built-in browser assistant.
- `_headers` — CORS (`Access-Control-Allow-Origin: *`) for all agent discovery artifacts plus sandbox CSP for `/runtime/sandbox-worker.js`.

## 5-minute quickstart

Requires Node.js 22+ (`node --version`). No `npm install` needed to run the generator.

### 1. Scaffold a new program

```bash
node program-kit/cli.mjs init \
  --out ./my-program \
  --id county-transit \
  --name "County Transit Discount" \
  --short Transit
```

This creates:
- `./my-program/rules.json` — starter rules file (all limits start as `null` until you fill them from an official source).
- `./my-program/program.config.json` — site title, theme color, accepted fields, and sample assistant queries.

### 2. Try building the included verified example

A verified example (`program-kit/examples/demo-fpl-screener.rules.json`) uses the exact official 2026 HHS Federal Poverty Guidelines at 150% FPL:

```bash
node program-kit/cli.mjs build \
  --rules program-kit/examples/demo-fpl-screener.rules.json \
  --out ./demo-site
```

### 3. Validate spec conformance & source traceability

```bash
node program-kit/cli.mjs validate --site ./demo-site
```

`validate` runs three checks:
1. Upstream `build_network.mjs --check` (verifies the compiled `.network.json`, `agent-mcp.json`, `.well-known/nsdeploy*.json`, and `bridge/action-bridge.html` match the `.hocon` and manifest).
2. `tools/audit-spec.mjs --site <dir>` (audits MVP Profile 0.3 schema, `sly_data` deny-by-default `[]`, `links.json`, `_headers` CORS, and browser runtime files).
3. `rules.json` traceability (checks every period has valid ISO effective dates and every source has an `https://` URL).

### 4. Preview locally & connect to Safety Net Switchboard

Serve the generated folder with CORS (e.g. `npx serve ./demo-site --cors -l 8090`), then open Safety Net Switchboard (`https://sns-navigator.onrender.com/` or `http://127.0.0.1:8180/`), scroll to **Connect another agentic site**, enter your site's URL, and click **Inspect manifest**.

You can immediately inspect your site's manifest, `sly_data` policy, and internal agents, and run a consent-gated `get_program_rules` or `check_eligibility` call live in the **Agent Activity** panel.

### 5. Deploy as a static site

Upload `./demo-site` to any static host that honors `_headers` (Cloudflare Pages, Render Static Sites, Netlify) or configure `Access-Control-Allow-Origin: *` on:
- `/agent-manifest.json`
- `/<network>.network.json`
- `/links.json`
- `/agent-mcp.json`
- `/rules.json`
- `/.well-known/nsdeploy.json` and `/.well-known/nsdeploy-agent.json`

Then validate with `--production` to confirm zero `localhost` URLs:

```bash
node program-kit/cli.mjs validate --site ./demo-site --production
```

## Rules authoring contract

- **Never invent numbers.** Leave any unverified value `null` and list it in the period's `unverified` array so the page discloses it transparently.
- **Always date-gate periods.** Set `effective_from` (`YYYY-MM-DD`) and `effective_to` (`YYYY-MM-DD` or `null` when open-ended). Outside all periods, `screener-kit.js` fails closed ("cannot tell") instead of guessing.
- **Cite primary official URLs.** Every displayed benefit figure or income limit links directly to its verified `https://` government source.
- **Unofficial labeling.** Keep `"unofficial": true` and avoid agency logos or trademarks unless published by the agency itself.
