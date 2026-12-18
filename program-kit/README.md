# Program kit

Everything a new program site needs, so one more benefit (another state's WIC, a
county utility program, a food bank's intake rules) can join the switchboard as its
own agent site without touching the navigator's code.

| Path | What it is |
| --- | --- |
| `lib/screener-kit.js` | The shared screening engine: picks the rules period by date (fails closed when none applies), runs the income-threshold screen, the shared field vocabulary and schemas, and the HHS cross-check. No LLM does any math. |
| `template/rules.example.json` | The rules file shape. Every limit starts as `null` with a TODO. Copy numbers only from the agency's published table and cite the URL, effective dates and the date you checked. |
| `template/js/program.js` | The program's screen. The default uses `thresholdScreen`; a program with a benefit formula (see `sites/snap-fl/js/program.js`) replaces it. |
| `template/js/actions-common.js` | The two read-only actions every program shares: `get_program_rules` and `check_eligibility`. |
| `template/bridge/bridge-actions.js` | Registers those actions on the spec's action bridge so other sites' agents can call them, read-only. |
| `template/index.html`, `page.js`, `styles.css` | The program's own page: limits in effect, sources, unverified values, and its assistant. |
| `template/network.hocon.tmpl`, `agent-manifest.json.tmpl`, `_headers.tmpl` | The MVP Profile 0.3 files. `generate.mjs` fills them in and runs the spec's `build_network.mjs`. |

## Build a standalone program-agent site (community CLI)

You can generate a complete, self-contained Open Agentic Web (MVP Profile 0.3) program site outside this repo from any cited `rules.json`:

```bash
node program-kit/cli.mjs init --out ./my-program --id county-transit --name "County Transit Discount" --short Transit
node program-kit/cli.mjs build --rules program-kit/examples/demo-fpl-screener.rules.json --out ./demo-site
node program-kit/cli.mjs validate --site ./demo-site --production
```

See **[docs/build-your-own-program-agent.md](../docs/build-your-own-program-agent.md)** for the complete 5-minute guide, rules contract, and deployment steps.

## Add a program to this switchboard

```powershell
node program-kit/new-program.mjs --id tx-wic --network tx_wic_screener --name "Texas WIC" --short WIC --port 8085
# fill sites/tx-wic/rules.json from the agency's published table
node tools/generate.mjs
node tools/check-all.mjs
```

The new program appears in the navigator's directory and gets its own consent card.
The navigator shares only `household_size` and `monthly_gross_income` with it until
you widen `tools/navigator/share-policy.json`, and never more than the program's
manifest says it accepts.

## Rules for rules

- Never invent a number. If a value can't be found in an official source, leave it
  `null` and add a line to the period's `unverified` list. The page shows that list.
- Each period has `effective_from` and `effective_to`. Outside every period the screen
  answers "cannot tell" instead of guessing.
- Keep the site's label as an unofficial screener, with no agency logos or trademarks.
