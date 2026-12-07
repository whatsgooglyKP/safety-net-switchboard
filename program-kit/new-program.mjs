#!/usr/bin/env node
// Adds a new program site from the kit:
//   node program-kit/new-program.mjs --id tx-wic --network tx_wic_screener --name "Texas WIC" --short WIC --port 8085
// It writes sites/<id>/rules.json from rules.example.json (all limits null, marked TODO),
// adds the program to sites.config.json and tools/navigator/share-policy.json (household
// size and income only), and leaves everything else to `node tools/generate.mjs`.
// Fill rules.json from the agency's published table before anyone uses the site.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const id = arg("id"), network = arg("network"), name = arg("name"), short = arg("short") || name, port = Number(arg("port"));
if (!id || !/^[a-z0-9-]+$/.test(id) || !network || !/^[a-z][a-z0-9_]*$/.test(network) || !name || !port) {
  console.error('Usage: node program-kit/new-program.mjs --id <a-z0-9-> --network <snake_case> --name "<Program name>" [--short <short>] --port <port>');
  process.exit(2);
}
const configPath = join(ROOT, "sites.config.json");
const config = JSON.parse(readFileSync(configPath, "utf8"));
if (config.programs.some((p) => p.id === id || p.network === network)) { console.error(`${id} or ${network} already exists.`); process.exit(1); }
const folder = `sites/${id}`;
mkdirSync(join(ROOT, folder), { recursive: true });
const rulesPath = join(ROOT, folder, "rules.json");
if (!existsSync(rulesPath)) {
  const rules = JSON.parse(readFileSync(join(ROOT, "program-kit/template/rules.example.json"), "utf8"));
  rules.program = name; rules.program_id = id;
  writeFileSync(rulesPath, `${JSON.stringify(rules, null, 2)}\n`);
}
config.programs.push({
  id, folder, port, network, front_man: `${network.replace(/_screener$/, "")}_agent`,
  brand: `${name} Screener (unofficial)`, title: `${name} screener`, short, program_name: name, theme: "#33507a",
  description: `Unofficial screener for ${name}. TODO: one sentence on what it checks.`,
  assistant_sentence: `Ask about ${name}'s income limits, or whether a household is likely to qualify.`,
  purpose: `check ${name} with its published income limits`,
  accepts: ["household_size", "monthly_gross_income", "current_benefits", "as_of"],
  required: ["household_size", "monthly_gross_income"], extra_how: "",
  sample_queries: [`Who can get ${name}?`, `What are the ${name} income limits?`],
});
config.environments.local[id] = `http://localhost:${port}`;
config.environments.production[id] = `https://TODO-${id}.example`;
writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);
const policyPath = join(ROOT, "tools/navigator/share-policy.json");
const policy = JSON.parse(readFileSync(policyPath, "utf8"));
policy[id] = { check_eligibility: { household_size: true, monthly_gross_income: true } };
writeFileSync(policyPath, `${JSON.stringify(policy, null, 2)}\n`);
console.log(`Added ${id}. Next: fill ${folder}/rules.json from the agency's table, then run node tools/generate.mjs and node tools/check-all.mjs.`);
