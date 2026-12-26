# Test fixtures

These files are **test fixtures captured from real public responses**. They are not live lookups, and the numbers were not invented.

The default browser tests (`node tools/e2e.mjs`) replay these bodies so CI does not depend on HHS or USDA availability. Live checks stay on a separate command: `node tools/e2e.mjs --live` and `node tools/check-live.mjs`.

| File | Captured from | Captured |
| --- | --- | --- |
| `hhs-2026-us-3.json` | `https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines/api/2026/us/3` | 2026-12-26, HTTP 200 |
| `hhs-2025-us-3.json` | `https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines/api/2025/us/3` | 2026-12-26, HTTP 200 |
| `usda-32726-count.json` | USDA FNS SNAP retailer query for Florida ZIP 32726, `returnCountOnly=true` | 2026-12-26, HTTP 200 |
| `usda-32726-rows.json` | USDA FNS SNAP retailer query for Florida ZIP 32726, first 8 stores by name | 2026-12-26, HTTP 200 |

Each JSON file keeps the original response body under `body`, plus the source URL and capture time.
