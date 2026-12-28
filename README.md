# Safety Net Switchboard

**Unofficial benefits screener.** Not a government website, not affiliated with any
agency, and no agency logos or trademarks. Results are estimates from published rules;
only the agency that runs a program can decide eligibility. It keeps no records.

A family fills in one form on the **navigator** site. The navigator then asks four
separate **program sites** (Florida SNAP, Florida WIC, Lifeline, Florida LIHEAP) as
cross-site peers on the Worldwide Agentic Web (MVP Profile 0.3). Each program site
runs on its own origin, publishes its own `agent-manifest.json`, network JSON and
`links.json`, and screens with a fixed calculation from its own cited `rules.json`.
No language model does eligibility math.

Built for the Open Agentic Web Challenge.

## What happens on the page

1. The visitor answers the form. Nothing leaves the browser tab yet.
2. The navigator shows one **consent card** per destination (HHS poverty guideline,
   each program site, and later USDA store data). Each card names the host, the purpose
   and exactly which fields it will receive.
3. For each card the visitor allows, the navigator loads that program's manifest,
   checks it publishes the expected network and an action bridge, and calls the
   program's read-only `check_eligibility` action through the spec's action bridge.
   The program's code runs on the program's own origin.
4. Result cards explain each outcome in plain language, with the numbers used, the
   sources, any unverified value, and how to apply. A short plan orders the results;
   for example, getting SNAP first can make the household income-eligible for WIC,
   Lifeline and LIHEAP.
5. If a SNAP result comes back and a ZIP was entered, a separate card offers a live
   lookup of stores that take SNAP (USDA's public retailer data), sending only the ZIP.

Skipped cards are never contacted (the end-to-end test checks this).

### What each site gets

Sharing is deny-by-default. `tools/navigator/share-policy.json` lists the fields per
program and action; the navigator also drops any field the program's manifest does
not accept and any field the program's action schema does not declare. List fields are
narrowed to the values that matter to that program.

| Destination | Receives |
| --- | --- |
| HHS poverty guidelines API | household size |
| Florida SNAP site | size, gross and earned income, 60+/disabled yes/no, dependent care, medical (60+/disabled), rent, pays heating/cooling |
| Florida SNAP store lookup | ZIP code only |
| Florida WIC site | size, expected babies, income, counts of pregnant women / new moms / children under 5, and only SNAP, Medicaid, TANF from current benefits |
| Lifeline site | size, income, and only SNAP, Medicaid, SSI, public housing, Veterans Pension |
| Florida LIHEAP site | size, income, pays heating/cooling, and only SNAP, TANF, SSI |

Names, addresses and contact details are never asked for.

### The assistants

Every site also runs the spec's browser runtime as an assistant (bring your own key,
or **Connect with Otari** / OpenRouter in "AI model settings"). The key stays in that
browser and is never sent to a peer. The navigator's agent lists the four program
networks as partners; the runtime asks the visitor before each partner call (its own
consent card) and sends the partner only the request text. The runtime's sly_data
allow lists are empty (`[]`), so no private data rides along with partner calls. Every
website action is marked read, write or irreversible; all program actions are read,
and the navigator's only write is filling its own form.

## Layout

| Path | What |
| --- | --- |
| `sites/navigator/` | The navigator site (form, consent cards, results, assistant) |
| `sites/snap-fl/`, `sites/wic-fl/`, `sites/lifeline/`, `sites/liheap-fl/` | One program site each; `rules.json` holds every number with sources |
| `program-kit/` | Standalone Program-Agent Generator CLI (`cli.mjs`), screening library, templates, and verified example ([guide](docs/build-your-own-program-agent.md)) |
| `sites.config.json` | Site names, ports, local and production URLs |
| `tools/generate.mjs` | Fills templates, copies the runtime, builds and validates every network |
| `tools/serve-all.mjs` | Serves all five sites on their own local origins, with CORS |
| `tools/check-all.mjs` | Spec validators + unit tests + partner checks |
| `tools/e2e.mjs` | Browser test of the whole cross-site flow, with screenshots |
| `tools/rules-report.mjs` | Writes `RULES.md` from the rules files |
| `tools/check-sources.mjs` | Checks every cited source URL still answers |
| `tools/verify-rules-online.mjs` | Checks active FY 2027 rule numbers against official DCF, LIHEAP and HHS sources |
| `vendor/agentify-website/` | The spec's runtime and scripts, unchanged (Apache-2.0, commit in `UPSTREAM_COMMIT.txt`) |
| `RULES.md` | Every rule value, its source and effective dates, and what is still TODO |

## Build your own program agent (reusable community toolkit)

Any civic developer, agency, or nonprofit can generate a standalone, MVP Profile 0.3 conforming program-agent site from a single cited `rules.json`:

```bash
node program-kit/cli.mjs build --rules program-kit/examples/demo-fpl-screener.rules.json --out ./demo-site
node program-kit/cli.mjs validate --site ./demo-site --production
```

Once hosted over HTTPS with CORS, paste its URL into the navigator's **Connect another agentic site** drawer to inspect its manifest and call its read-only actions with consent. Full guide: **[docs/build-your-own-program-agent.md](docs/build-your-own-program-agent.md)**.

## Run it on Windows (PowerShell, no WSL)

Needs Node.js 22 or newer (`node --version`). Python is not needed.

```powershell
git clone https://github.com/whatsgooglyKP/safety-net-switchboard.git
cd safety-net-switchboard
node tools/generate.mjs        # build all five sites for local URLs
node tools/serve-all.mjs       # leave this window open; Ctrl+C stops all five
```

Open http://127.0.0.1:8180/ for the navigator. The program sites run at
http://localhost:8081 (SNAP), :8082 (WIC), :8083 (Lifeline) and :8084 (LIHEAP).
The navigator uses `127.0.0.1` and the programs use `localhost` on purpose, so the
browser treats them as different sites, like real separate hosting. If a port is
taken, change it in `sites.config.json` and run `node tools/generate.mjs` again.

Checks, in a second PowerShell window:

```powershell
node tools/check-all.mjs       # spec build checks, unit tests, check_partner on every network
npm test                       # unit tests only
node tools/check-sources.mjs   # are the cited sources still online? (needs internet)
npm install                    # once, for the browser test
npx playwright install chromium
node tools/e2e.mjs             # browser flow with labeled HHS/USDA fixtures
node tools/e2e-csp.mjs         # same flow with production headers; fails on CSP violations
node tools/e2e.mjs --live      # hosted sites and the real HHS/USDA endpoints
node tools/check-live.mjs      # are the live HHS and USDA endpoints answering?
npm run verify-rules-live      # do active FY 2027 rules match the official DCF, LIHEAP and HHS sources?
```

macOS/Linux use the same commands.

## Hosting

Each site is plain static files and needs its own origin. The five live sites are
`sns-navigator`, `sns-snap-fl`, `sns-wic`, `sns-lifeline` and `sns-liheap` on
`onrender.com`. `render.yaml` describes those Render static sites and their headers.
Committed manifests and network files use the production URLs.

1. Keep the five `https://` URLs in `sites.config.json` under `environments.production`.
2. `node tools/generate.mjs --env production` before you commit or deploy.
3. Serve these paths with `Access-Control-Allow-Origin: *`: `/agent-manifest.json`,
   `/<network>.network.json`, `/links.json`, `/agent-mcp.json`, `/.well-known/*`, and
   `/rules.json` (programs) or `/programs.json` (navigator). Each site's `_headers` file
   lists them, for hosts that read `_headers` (Netlify, Cloudflare Pages).
4. Run `node vendor/agentify-website/scripts/check_partner.mjs https://<program>/<network> --origin https://<navigator>` for each program.

Deploy, rollback, header checks and the current auto-deploy limitation are in
[docs/operations.md](docs/operations.md). GitHub Actions runs the unit tests, the full
check suite and the browser end-to-end test on every pull request.

## Live data

- HHS ASPE poverty guidelines API (`aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines/api`), after consent.
- USDA FNS SNAP retailer locations (public ArcGIS layer published by FNS), after consent, ZIP only.

## Limits

- It screens income and simple categorical rules only. Agencies also check
  citizenship and immigration status, work rules, students, resources and more.
- Values that could not be verified are marked TODO in `RULES.md` and on each site.
  Outside a rules period's dates the screener answers "cannot tell".
- Florida only for SNAP, WIC and LIHEAP; Lifeline uses the federal table.

## License

MIT (see `LICENSE`). `vendor/agentify-website/` keeps its Apache-2.0 license.
