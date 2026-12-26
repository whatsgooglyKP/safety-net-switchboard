// Replay labeled test fixtures captured from real HHS and USDA responses.
// Used by the default browser tests so CI does not depend on those live endpoints.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const load = (name) => JSON.parse(readFileSync(join(ROOT, "tests/fixtures", name), "utf8"));

export const FIXTURES = {
  hhs2026: load("hhs-2026-us-3.json"),
  hhs2025: load("hhs-2025-us-3.json"),
  usdaCount: load("usda-32726-count.json"),
  usdaRows: load("usda-32726-rows.json"),
};

export async function installLiveFixtures(context, { failHhs = false, failUsda = false } = {}) {
  await context.route("https://aspe.hhs.gov/**", async (route) => {
    if (failHhs) {
      await route.fulfill({ status: 403, contentType: "text/plain", body: "fixture error path: HHS refused" });
      return;
    }
    const url = route.request().url();
    const fixture = url.includes("/2025/") ? FIXTURES.hhs2025 : FIXTURES.hhs2026;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fixture.body) });
  });
  await context.route("https://services1.arcgis.com/**", async (route) => {
    if (failUsda) {
      await route.fulfill({ status: 403, contentType: "text/plain", body: "fixture error path: USDA refused" });
      return;
    }
    const url = new URL(route.request().url());
    const fixture = url.searchParams.get("returnCountOnly") === "true" ? FIXTURES.usdaCount : FIXTURES.usdaRows;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(fixture.body) });
  });
}
