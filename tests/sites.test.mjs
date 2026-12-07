// Site wiring tests: every program action registers with the spec runtime's own
// registry, schemas reject extra fields, the navigator never shares more than a program
// accepts, and no published file names an agency logo or carries a key.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ActionRegistry } from "../vendor/agentify-website/runtime/actions.js";
import { shareFor } from "../sites/navigator/js/switchboard.js";

const ROOT = new URL("..", import.meta.url).pathname;
const config = JSON.parse(readFileSync(join(ROOT, "sites.config.json"), "utf8"));
const programs = JSON.parse(readFileSync(join(ROOT, "sites/navigator/programs.json"), "utf8"));

for (const p of config.programs) {
  test(`${p.id}: actions register on the bridge and match the manifest`, async () => {
    const { programActions } = await import(join(ROOT, p.folder, "js/actions-common.js"));
    const manifest = JSON.parse(readFileSync(join(ROOT, p.folder, "agent-manifest.json"), "utf8"));
    const registry = new ActionRegistry();
    const scope = { base: "http://localhost:1", network: p.network };
    const defs = programActions({ availability: "bridge", callerOrigins: ["*"] });
    for (const d of defs) registry.register(scope, d);
    assert.deepEqual(defs.map((d) => d.name).sort(), [...manifest.actions.agentTools].sort());
    for (const d of defs) {
      assert.equal(d.effect, "read", `${d.name} only reads`);
      assert.equal(d.inputSchema.additionalProperties, false);
    }
    const check = defs.find((d) => d.name === "check_eligibility");
    assert.deepEqual(Object.keys(check.inputSchema.properties).sort(), [...manifest.x_switchboard.accepts.check_eligibility].sort());
  });
}

test("navigator shares with each program only fields that program accepts", () => {
  const context = { household_size: 3, monthly_gross_income: 3300, monthly_earned_income: 3300, has_elderly_or_disabled: false, monthly_dependent_care: 0, monthly_medical_costs_elderly_disabled: 0, monthly_housing_cost: 1100, pays_heating_or_cooling: true, pregnant_women: 1, expected_babies: 1, new_moms: 0, children_under_5: 1, current_benefits: ["medicaid", "ssi"], zip: "32726" };
  for (const p of programs) {
    const manifest = JSON.parse(readFileSync(join(ROOT, config.programs.find((x) => x.id === p.id).folder, "agent-manifest.json"), "utf8"));
    const sent = shareFor(context, p.share.check_eligibility, manifest.x_switchboard.accepts.check_eligibility);
    for (const key of Object.keys(sent)) assert.ok(manifest.x_switchboard.accepts.check_eligibility.includes(key), `${p.id} got ${key}`);
    assert.ok(!("zip" in sent), `${p.id} must not get the ZIP code`);
  }
  const wic = shareFor(context, programs.find((p) => p.id === "wic-fl").share.check_eligibility, null);
  assert.deepEqual(wic.current_benefits, ["medicaid"]);
  assert.ok(!("monthly_housing_cost" in wic));
  const lifeline = shareFor(context, programs.find((p) => p.id === "lifeline").share.check_eligibility, null);
  assert.deepEqual(Object.keys(lifeline).sort(), ["current_benefits", "household_size", "monthly_gross_income"]);
  const stores = shareFor(context, programs.find((p) => p.id === "snap-fl").share.find_snap_stores, null);
  assert.deepEqual(stores, { zip: "32726" });
});

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (name === "runtime" || name === "node_modules" || name === ".git") continue;
    if (statSync(path).isDirectory()) yield* files(path);
    else yield path;
  }
}

test("published files carry no keys, no agency logos, and say unofficial", () => {
  for (const path of files(join(ROOT, "sites"))) {
    if (!/\.(html|js|json|hocon|css)$/.test(path)) continue;
    const text = readFileSync(path, "utf8");
    assert.ok(!/sk-[A-Za-z0-9]{20,}|Bearer [A-Za-z0-9]/.test(text), `possible key in ${path}`);
    assert.ok(!/<img[^>]+(seal|logo)/i.test(text), `logo image in ${path}`);
  }
  for (const site of ["navigator", "snap-fl", "wic-fl", "lifeline", "liheap-fl"]) {
    assert.match(readFileSync(join(ROOT, "sites", site, "index.html"), "utf8"), /Unofficial screener/);
  }
});
