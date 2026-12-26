#!/usr/bin/env node
// Live checks against the real HHS and USDA endpoints. This is separate from CI.
// A 403 or network failure is reported; the script does not invent a substitute body.
const targets = [
  ["HHS 2026 size 3", "https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines/api/2026/us/3"],
  ["USDA SNAP retailers", "https://services1.arcgis.com/RLQu0rK7h4kbsBq5/arcgis/rest/services/snap_retailer_location_data/FeatureServer/0?f=json"],
];
let bad = 0;
for (const [label, url] of targets) {
  try {
    const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(25000), headers: { "user-agent": "Mozilla/5.0 (source link check)" } });
    const note = response.ok ? "OK" : `HTTP ${response.status}`;
    if (!response.ok) bad += 1;
    console.log(`${note.padEnd(12)} ${label}  ${url}`);
  } catch (error) {
    bad += 1;
    console.log(`${"ERROR".padEnd(12)} ${label}  ${error.message}`);
  }
}
process.exit(bad ? 1 : 0);
