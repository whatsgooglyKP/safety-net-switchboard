import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const CLI = join(ROOT, "program-kit", "cli.mjs");
const EXAMPLE_RULES = join(ROOT, "program-kit", "examples", "demo-fpl-screener.rules.json");

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
}

test("program-kit CLI: init, build, validate, and screen end-to-end", async () => {
  const work = mkdtempSync(join(tmpdir(), "oawc-kit-test-"));
  try {
    // 1. init
    const initDir = join(work, "scaffold");
    const initRes = runCli(["init", "--out", initDir, "--id", "county-transit", "--name", "County Transit Discount", "--short", "Transit"]);
    assert.equal(initRes.status, 0, `init failed: ${initRes.stderr}`);
    assert.ok(existsSync(join(initDir, "rules.json")), "init writes rules.json");
    assert.ok(existsSync(join(initDir, "program.config.json")), "init writes program.config.json");
    const scaffoldCfg = JSON.parse(readFileSync(join(initDir, "program.config.json"), "utf8"));
    assert.equal(scaffoldCfg.network, "county_transit_screener");

    // 2. build from verified example rules.json
    const siteDir = join(work, "demo-site");
    const buildRes = runCli(["build", "--rules", EXAMPLE_RULES, "--out", siteDir]);
    assert.equal(buildRes.status, 0, `build failed: ${buildRes.stdout}\n${buildRes.stderr}`);

    for (const rel of [
      "index.html",
      "agent-manifest.json",
      "demo_fpl_discount_screener.hocon",
      "demo_fpl_discount_screener.network.json",
      "links.json",
      "_headers",
      "rules.json",
      "bridge/action-bridge.html",
      "bridge/bridge-actions.js",
      "js/program.js",
      "js/screener-kit.js",
      "runtime/index.js",
    ]) {
      assert.ok(existsSync(join(siteDir, rel)), `expected generated file: ${rel}`);
    }

    // 3. validate (--production confirms zero localhost URLs + MVP Profile 0.3 conformance)
    const valRes = runCli(["validate", "--site", siteDir, "--production"]);
    assert.equal(valRes.status, 0, `validate failed: ${valRes.stdout}\n${valRes.stderr}`);
    assert.match(valRes.stdout, /PASS\s+build_network\.mjs --check/);
    assert.match(valRes.stdout, /PASS\s+MVP Profile 0\.3 audit/);
    assert.match(valRes.stdout, /PASS\s+rules\.json traceability/);

    // 4. execute generated deterministic screener
    const { Program } = await import(pathToFileURL(join(siteDir, "js", "program.js")).href);
    const rules = JSON.parse(readFileSync(join(siteDir, "rules.json"), "utf8"));

    const eligible = Program.screen(rules, { household_size: 3, monthly_gross_income: 3000, as_of: "2026-12-18" });
    assert.equal(eligible.status, "likely_eligible");
    assert.equal(eligible.sources[0].url, "https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines");

    const overLimit = Program.screen(rules, { household_size: 3, monthly_gross_income: 4000, as_of: "2026-12-18" });
    assert.equal(overLimit.status, "likely_not_eligible");

    const expired = Program.screen(rules, { household_size: 3, monthly_gross_income: 1000, as_of: "2028-06-01" });
    assert.equal(expired.ok, false);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
