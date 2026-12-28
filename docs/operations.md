# Deploy, rollback and operations

Safety Net Switchboard is five free Render static sites. This note is for the person who hosts them. It does not change a live site by itself.

## Sites

| Render name | Folder | Production URL |
| --- | --- | --- |
| sns-navigator | `sites/navigator` | https://sns-navigator.onrender.com |
| sns-snap-fl | `sites/snap-fl` | https://sns-snap-fl.onrender.com |
| sns-wic | `sites/wic-fl` | https://sns-wic.onrender.com |
| sns-lifeline | `sites/lifeline` | https://sns-lifeline.onrender.com |
| sns-liheap | `sites/liheap-fl` | https://sns-liheap.onrender.com |

Each site is its own origin. The build command is `node tools/generate.mjs --env production`. Committed manifests, network files and `sites/navigator/programs.json` must keep those production URLs.

## Before you deploy

On Windows PowerShell, with Node.js 22 or newer:

```powershell
node tools/check-production-urls.mjs
npm test
node tools/generate.mjs
node tools/check-all.mjs
npm install
npx playwright install chromium
node tools/e2e.mjs
node tools/e2e-csp.mjs
node tools/generate.mjs --env production
```

`generate.mjs` without `--env production` rewrites the sites for local URLs. Always regenerate production files before you commit or deploy.

Python is not required to build or test. If you use Python for your own checks, 3.11 or newer is enough.

GitHub Actions runs the same checks on Ubuntu 24.04. That pin matters because `ubuntu-latest` is now Ubuntu 26.04, and the pinned Playwright 1.57 browser install does not support that image.

Default browser tests replay labeled fixtures captured from real HHS and USDA responses (`tests/fixtures/`). That keeps CI independent of those endpoints. Live checks stay separate:

```powershell
node tools/check-live.mjs
npm run verify-rules-live
node tools/e2e.mjs --live
```

`node tools/e2e.mjs` also runs a fixture error path for a refused HHS or USDA lookup. `node tools/e2e-csp.mjs` serves the production `_headers` and fails on unexpected Content-Security-Policy violations.

## Manual deploy (current live path)

Render auto-deploy is set to `commit` on all five services, and `render.yaml` asks for the same. After the first Blueprint sync on 7 Dec 2026, every later live deploy was started by hand (`trigger: api`). A push to `main` has not been starting a new deploy.

Until that is fixed in the Render dashboard:

1. Merge only after the GitHub Check workflow is green.
2. In Render, open each of the five static sites and choose **Manual Deploy → Deploy latest commit**.
3. Confirm each site's latest deploy is the commit you intend to ship.
4. Run `node tools/check-all.mjs --live` and, if you want the browser flow against production, `node tools/e2e.mjs --live`.

Do not create new Render credentials from this repository. Reconnect GitHub on the existing services if auto-deploy should start working: each service must stay linked to `whatsgooglyKP/safety-net-switchboard`, branch `main`, with auto-deploy on.

## Headers

After a production deploy, these must still be true:

- Public agent files send `Access-Control-Allow-Origin: *`.
- `/runtime/sandbox-worker.js` keeps `default-src 'none'; script-src blob:; connect-src 'none'; worker-src 'none'`.
- `/bridge/action-bridge.html` stays framable, because other agent sites load it.
- Page CSP must still allow Connect with Otari, OpenRouter, the browser runtime, HHS, USDA and the program-site iframes.

`tools/generate.mjs` writes each site's `_headers` file. Render reads the headers in `render.yaml`.

## Rollback

1. In each Render static site, open **Events** or **Deploys**.
2. Pick the last known-good deploy and choose **Rollback** (or redeploy that commit).
3. Roll back all five sites to the same commit so the navigator and the program sites stay compatible.
4. Recheck `https://sns-navigator.onrender.com/programs.json` and one program `agent-manifest.json`.

A rollback does not need a new build if the earlier deploy is still available. If it is not, redeploy the earlier git commit.

## If a program site or live data source fails

The navigator asks each destination only after consent. A failed program site shows an error card for that program and still shows the others. A failed HHS lookup does the same. A SNAP store lookup failure stays on the SNAP card. Rules outside their dates answer "cannot tell" or refuse to screen.

## Secrets

Provider keys stay in the visitor's browser (BYOK, Connect with Otari, or OpenRouter). Do not put keys in the repo, in Render environment variables for these static sites, or in chat logs.
