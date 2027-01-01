# Test fixtures

These files are **test fixtures captured from real public responses**. They are not live lookups, and the numbers were not invented.

The default browser tests (`node tools/e2e.mjs`) replay these bodies so CI does not depend on HHS or USDA availability. Live checks stay on a separate command: `node tools/e2e.mjs --live` and `node tools/check-live.mjs`.

| File | Captured from | Captured |
| --- | --- | --- |
| `hhs-2026-us-3.json` | `https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines/api/2026/us/3` | 2026-12-26, HTTP 200 |
| `hhs-2025-us-3.json` | `https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines/api/2025/us/3` | 2026-12-26, HTTP 200 |
| `usda-32726-count.json` | USDA FNS SNAP retailer query for Florida ZIP 32726, `returnCountOnly=true` | 2026-12-26, HTTP 200 |
| `usda-32726-rows.json` | USDA FNS SNAP retailer query for Florida ZIP 32726, first 8 stores by name | 2026-12-26, HTTP 200 |
| `dcf-appendix-a1-fy27.json` | Florida DCF Appendix A-1 PDF text from `https://ffic.myflfamilies.com/manual/essfiles/31176.pdf` | 2026-12-28, HTTP 200 |
| `fl-liheap-plan-fy2027.json` | Florida accepted FFY 2027 LIHEAP Model State Plan PDF text from `https://liheapch.ncat.org/docs/2027/state-plans/FL_Plan_2027.pdf` | 2026-12-28, HTTP 200 |
| `hhs-poverty-guidelines-2026.json` | HHS ASPE 2026 poverty guidelines page `https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines` | 2026-12-28, HTTP 200 |

Each JSON file keeps the original response body under `body`, plus the source URL and capture time.

`npm test` checks the active FY 2027 rules against these labeled captures. The live official URLs are checked separately with `npm run verify-rules-live`.
