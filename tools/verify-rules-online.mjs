#!/usr/bin/env node
// Verifies active FY 2027 rule numbers against official public sources.
// Default CI uses labeled text fixtures. Live fetches stay on this command.
//
//   node tools/verify-rules-online.mjs              fetch the live official URLs
//   node tools/verify-rules-online.mjs --fixtures   replay labeled captures
import { inflateSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const UA = "Mozilla/5.0 (safety-net-switchboard rule verification)";

export const SOURCES = {
  dcfAppendixA1: "https://ffic.myflfamilies.com/manual/essfiles/31176.pdf",
  flLiheapPlan: "https://liheapch.ncat.org/docs/2027/state-plans/FL_Plan_2027.pdf",
  hhsPovertyGuidelines: "https://aspe.hhs.gov/topics/poverty-economic-mobility/poverty-guidelines",
};

export const FIXTURES = {
  dcfAppendixA1: join(ROOT, "tests/fixtures/dcf-appendix-a1-fy27.json"),
  flLiheapPlan: join(ROOT, "tests/fixtures/fl-liheap-plan-fy2027.json"),
  hhsPovertyGuidelines: join(ROOT, "tests/fixtures/hhs-poverty-guidelines-2026.json"),
};

const money = (value) => Number(String(value).replace(/[$,]/g, ""));

export function normalizeText(text) {
  return String(text || "")
    .replace(/\u00a0/g, " ")
    .replace(/en-US/g, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/\r/g, "");
}

function unescapePdfLiteral(lit) {
  let s = lit.slice(1, -1);
  s = s.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\t/g, "\t")
    .replace(/\\\(/g, "(").replace(/\\\)/g, ")").replace(/\\\\/g, "\\");
  return s.replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
}

/** Extract readable text from a PDF by inflating content streams and joining literal strings. */
export function extractPdfText(buffer) {
  const raw = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  const latin = raw.toString("latin1");
  const parts = [];
  const streamRe = /stream\r?\n([\s\S]*?)endstream/g;
  let match;
  while ((match = streamRe.exec(latin))) {
    let inflated = Buffer.from(match[1], "latin1");
    try { inflated = inflateSync(inflated); }
    catch {
      try { inflated = inflateSync(inflated.subarray(0, Math.max(0, inflated.length - 2))); }
      catch { continue; }
    }
    const stream = inflated.toString("latin1");
    for (const lit of stream.matchAll(/\((?:\\.|[^\\)])*\)/g)) parts.push(unescapePdfLiteral(lit[0]));
  }
  return parts.join("");
}

function amountsBefore(text, marker, count) {
  const idx = text.indexOf(marker);
  if (idx < 0) throw new Error(`Could not find ${marker} in the source text.`);
  const before = text.slice(0, idx);
  const found = [...before.matchAll(/(?:\$)?\d{1,3}(?:,\d{3})+|\$\d+/g)].map((m) => money(m[0]));
  if (found.length < count) throw new Error(`Expected ${count} amounts before ${marker}, found ${found.length}.`);
  return found.slice(-count);
}

function firstMatch(text, re, label) {
  const match = text.match(re);
  if (!match) throw new Error(`Could not parse ${label} from the source text.`);
  return match;
}

export function parseDcfAppendixA1(text) {
  const normalized = normalizeText(text);
  if (!/October 1, 2026/.test(normalized)) throw new Error("DCF Appendix A-1 is missing the October 1, 2026 effective date.");
  if (!/Monthly 200% Gross/.test(normalized)) throw new Error("DCF Appendix A-1 is missing the Monthly 200% Gross Income Limit heading.");
  const gross200 = amountsBefore(normalized, "+$948", 10);
  const gross130 = amountsBefore(normalized, "+$616", 10);
  const net100 = amountsBefore(normalized, "+$474", 10);
  const allotment = amountsBefore(normalized, "+$225", 10);
  const sua = firstMatch(normalized, /Standard Utility Allowance\s*\$?\s*(\d+)/, "Standard Utility Allowance");
  const basic = firstMatch(normalized, /Basic Utility Allowance\s*\$?\s*(\d+)/, "Basic Utility Allowance");
  const phone = firstMatch(normalized, /Telephone Standard\s*\$?\s*(\d+)/, "Telephone Standard");
  const minBenefit = firstMatch(normalized, /Minimum Allotment for 1 or 2 Member Household[\s\S]{0,80}?\$(\d+)/, "minimum allotment");
  const shelter = firstMatch(normalized, /Maximum Shelter Deduction:[\s\S]{0,280}?\$(\d+)/, "maximum shelter deduction");
  const assets = firstMatch(normalized, /Asset Limit:[\s\S]{0,220}?\$(\d[\d,]*)[\s\S]{0,80}?\$(\d[\d,]*)/, "asset limits");
  const d13 = firstMatch(normalized, /1-3 Members \$(\d+?)(?=\s*4 Members)/, "1-3 member standard deduction");
  const d4 = firstMatch(normalized, /4 Members \$\s*(\d+)/, "4 member standard deduction");
  const d5 = firstMatch(normalized, /5 Members \$\s*(\d+)/, "5 member standard deduction");
  const d6 = firstMatch(normalized, /6\+ Members \$\s*(\d+)/, "6+ member standard deduction");
  return {
    effective: "2026-10-01",
    florida_gross_limit_200: { by_size: gross200.slice(0, 8), each_additional: 948, size_9: gross200[8], size_10: gross200[9] },
    gross_limit_130: { by_size: gross130.slice(0, 8), each_additional: 616 },
    net_limit_100: { by_size: net100.slice(0, 8), each_additional: 474 },
    max_allotment: { by_size: allotment.slice(0, 8), each_additional: 225 },
    florida_sua: { heating_cooling: Number(sua[1]), basic: Number(basic[1]), telephone: Number(phone[1]) },
    min_benefit_1_2_people: Number(minBenefit[1]),
    excess_shelter_cap: Number(shelter[1]),
    asset_limit: money(assets[1]),
    asset_limit_elderly_disabled: money(assets[2]),
    standard_deduction: {
      by_size: [Number(d13[1]), Number(d13[1]), Number(d13[1]), Number(d4[1]), Number(d5[1]), Number(d6[1])],
    },
  };
}

export function parseLiheapPlan(text) {
  const normalized = normalizeText(text);
  if (!/10\/01\/2026 to 09\/30\/2027/.test(normalized)) throw new Error("LIHEAP plan is missing Report Period 10/01/2026 to 09/30/2027.");
  if (!/Submission Accepted by CO/.test(normalized)) throw new Error("LIHEAP plan is not marked Submission Accepted by CO.");
  const heating = firstMatch(normalized, /2\.6 Describe estimated benefit levels[\s\S]{0,400}?Minimum Benefit\s*\$(\d+)\s*Maximum Benefit\s*\$(\d+?)(?=\s*2\.7)/, "Section 2.6 heating benefits");
  const cooling = firstMatch(normalized, /3\.6 Describe estimated benefit levels[\s\S]{0,400}?Minimum Benefit\s*\$(\d+)\s*Maximum Benefit\s*\$(\d+?)(?=\s*3\.7)/, "Section 3.6 cooling benefits");
  const crisis = firstMatch(normalized, /Year-round Crisis\s*\$([0-9,.]+)\s*maximum benefit/, "Section 4.12 year-round crisis maximum");
  if (!/4\.12 Indicate the maximum benefit for each type of crisis assistance offered/.test(normalized)) {
    throw new Error("LIHEAP plan is missing Section 4.12 crisis benefit maxima.");
  }
  return {
    report_period: "10/01/2026 to 09/30/2027",
    heating: { minimum: Number(heating[1]), maximum: Number(heating[2]) },
    cooling: { minimum: Number(cooling[1]), maximum: Number(cooling[2]) },
    crisis_maximum: money(crisis[1]),
  };
}

export function parseHhsPovertyGuidelines(htmlOrText) {
  const text = normalizeText(String(htmlOrText).replace(/<[^>]+>/g, " "));
  const block = firstMatch(text, /2026 POVERTY GUIDELINES FOR THE 48 CONTIGUOUS STATES AND THE DISTRICT OF COLUMBIA([\s\S]{0,500}?)For families\/households with more than 8 persons, add \$([0-9,]+)/, "2026 HHS poverty guidelines table");
  const rows = [...block[1].matchAll(/\b([1-8])\s+\$([0-9,]+)/g)];
  if (rows.length !== 8) throw new Error(`Expected 8 HHS poverty guideline rows, found ${rows.length}.`);
  return {
    year: 2026,
    by_size: rows.map((row) => money(row[2])),
    each_additional: money(block[2]),
  };
}

function loadRules(site) {
  return JSON.parse(readFileSync(join(ROOT, "sites", site, "rules.json"), "utf8"));
}

function activePeriod(rules, asOf) {
  return (rules.periods || []).find((period) => (!period.effective_from || period.effective_from <= asOf)
    && (!period.effective_to || asOf <= period.effective_to)) || null;
}

function sameList(actual, expected) {
  return Array.isArray(actual) && actual.length === expected.length && actual.every((value, i) => value === expected[i]);
}

function check(findings, ok, label, expected, actual) {
  if (ok) findings.push({ ok: true, label, expected, actual });
  else findings.push({ ok: false, label, expected, actual });
}

function ceilDiv(n, d) {
  return Math.ceil(n / d);
}

function ceilPercent(amount, percent) {
  return Math.ceil(Math.round(amount * (percent / 100) * 100) / 100);
}

export function compareActiveRules({ snap, liheap, wic, lifeline, dcf, plan, fpg, asOf = "2026-12-28" }) {
  const findings = [];
  const snapPeriod = activePeriod(snap, asOf);
  const liheapPeriod = activePeriod(liheap, asOf);
  const wicPeriod = activePeriod(wic, asOf);
  const lifelinePeriod = activePeriod(lifeline, asOf);
  if (!snapPeriod || snapPeriod.name !== "FY 2027") throw new Error(`No active SNAP FY 2027 period for ${asOf}.`);
  if (!liheapPeriod || !String(liheapPeriod.name).includes("FY 2027")) throw new Error(`No active LIHEAP FY 2027 period for ${asOf}.`);
  if (!wicPeriod) throw new Error(`No active WIC period for ${asOf}.`);
  if (!lifelinePeriod) throw new Error(`No active Lifeline period for ${asOf}.`);

  check(findings, sameList(snapPeriod.florida_gross_limit_200.by_size, dcf.florida_gross_limit_200.by_size),
    "SNAP FY 2027 200% gross limits sizes 1-8", dcf.florida_gross_limit_200.by_size, snapPeriod.florida_gross_limit_200.by_size);
  check(findings, snapPeriod.florida_gross_limit_200.each_additional === dcf.florida_gross_limit_200.each_additional,
    "SNAP FY 2027 200% gross each additional", dcf.florida_gross_limit_200.each_additional, snapPeriod.florida_gross_limit_200.each_additional);
  check(findings, sameList(snapPeriod.gross_limit_130.by_size, dcf.gross_limit_130.by_size),
    "SNAP FY 2027 130% gross limits sizes 1-8", dcf.gross_limit_130.by_size, snapPeriod.gross_limit_130.by_size);
  check(findings, snapPeriod.gross_limit_130.each_additional === dcf.gross_limit_130.each_additional,
    "SNAP FY 2027 130% gross each additional", dcf.gross_limit_130.each_additional, snapPeriod.gross_limit_130.each_additional);
  check(findings, sameList(snapPeriod.net_limit_100.by_size, dcf.net_limit_100.by_size),
    "SNAP FY 2027 100% net limits sizes 1-8", dcf.net_limit_100.by_size, snapPeriod.net_limit_100.by_size);
  check(findings, snapPeriod.net_limit_100.each_additional === dcf.net_limit_100.each_additional,
    "SNAP FY 2027 100% net each additional", dcf.net_limit_100.each_additional, snapPeriod.net_limit_100.each_additional);
  check(findings, sameList(snapPeriod.max_allotment.by_size, dcf.max_allotment.by_size),
    "SNAP FY 2027 maximum allotments sizes 1-8", dcf.max_allotment.by_size, snapPeriod.max_allotment.by_size);
  check(findings, snapPeriod.max_allotment.each_additional === dcf.max_allotment.each_additional,
    "SNAP FY 2027 maximum allotment each additional", dcf.max_allotment.each_additional, snapPeriod.max_allotment.each_additional);
  check(findings, snapPeriod.florida_sua.heating_cooling === dcf.florida_sua.heating_cooling,
    "SNAP FY 2027 Standard Utility Allowance", dcf.florida_sua.heating_cooling, snapPeriod.florida_sua.heating_cooling);
  check(findings, snapPeriod.florida_sua.basic === dcf.florida_sua.basic,
    "SNAP FY 2027 Basic Utility Allowance", dcf.florida_sua.basic, snapPeriod.florida_sua.basic);
  check(findings, snapPeriod.florida_sua.telephone === dcf.florida_sua.telephone,
    "SNAP FY 2027 Telephone Standard", dcf.florida_sua.telephone, snapPeriod.florida_sua.telephone);
  check(findings, snapPeriod.min_benefit_1_2_people === dcf.min_benefit_1_2_people,
    "SNAP FY 2027 minimum allotment for 1-2 people", dcf.min_benefit_1_2_people, snapPeriod.min_benefit_1_2_people);
  check(findings, snapPeriod.excess_shelter_cap === dcf.excess_shelter_cap,
    "SNAP FY 2027 maximum shelter deduction", dcf.excess_shelter_cap, snapPeriod.excess_shelter_cap);
  check(findings, snapPeriod.asset_limit === dcf.asset_limit, "SNAP FY 2027 asset limit", dcf.asset_limit, snapPeriod.asset_limit);
  check(findings, snapPeriod.asset_limit_elderly_disabled === dcf.asset_limit_elderly_disabled,
    "SNAP FY 2027 elderly/disabled asset limit", dcf.asset_limit_elderly_disabled, snapPeriod.asset_limit_elderly_disabled);
  check(findings, sameList(snapPeriod.standard_deduction.by_size, dcf.standard_deduction.by_size),
    "SNAP FY 2027 standard deductions", dcf.standard_deduction.by_size, snapPeriod.standard_deduction.by_size);

  const heatingCooling = `$${plan.heating.minimum} to $${plan.heating.maximum}`;
  check(findings, plan.heating.minimum === plan.cooling.minimum && plan.heating.maximum === plan.cooling.maximum,
    "LIHEAP FY 2027 heating and cooling min/max match", plan.heating, plan.cooling);
  check(findings, String(liheapPeriod.benefit?.text || "").includes(heatingCooling),
    "LIHEAP FY 2027 benefit text cites seasonal heating/cooling range", heatingCooling, liheapPeriod.benefit?.text);
  check(findings, String(liheapPeriod.benefit?.text || "").includes(`$${plan.crisis_maximum.toLocaleString("en-US")}`),
    "LIHEAP FY 2027 benefit text cites year-round crisis maximum", plan.crisis_maximum, liheapPeriod.benefit?.text);
  check(findings, /liheapch\.ncat\.org\/docs\/2027\/state-plans\/FL_Plan_2027\.pdf/.test(JSON.stringify(liheap.sources)),
    "LIHEAP rules cite the accepted FFY 2027 plan PDF", SOURCES.flLiheapPlan, (liheap.sources || []).map((s) => s.url));
  check(findings, !/stops at 8 people/i.test(liheap.screen?.too_large_reason || ""),
    "LIHEAP too_large_reason does not claim the table stops at 8 people", "household-size screening beyond 8", liheap.screen?.too_large_reason);

  for (let n = 1; n <= 8; n += 1) {
    const annual = fpg.by_size[n - 1];
    check(findings, snapPeriod.net_limit_100.by_size[n - 1] === ceilDiv(annual, 12),
      `SNAP FY 2027 net limit size ${n} equals ceil(HHS FPG / 12)`, ceilDiv(annual, 12), snapPeriod.net_limit_100.by_size[n - 1]);
    check(findings, wicPeriod.income_limit_annual.by_size[n - 1] === ceilPercent(annual, 185),
      `WIC annual limit size ${n} equals 185% of 2026 HHS FPG`, ceilPercent(annual, 185), wicPeriod.income_limit_annual.by_size[n - 1]);
    check(findings, lifelinePeriod.income_limit_annual.by_size[n - 1] === ceilPercent(annual, 135),
      `Lifeline annual limit size ${n} equals 135% of 2026 HHS FPG`, ceilPercent(annual, 135), lifelinePeriod.income_limit_annual.by_size[n - 1]);
  }
  check(findings, fpg.by_size[0] === 15960 && fpg.each_additional === 5680,
    "HHS 2026 poverty guideline base and increment", { size_1: 15960, each_additional: 5680 }, { size_1: fpg.by_size[0], each_additional: fpg.each_additional });

  const openTodos = [];
  for (const [label, rules] of [["SNAP", snap], ["WIC", wic], ["Lifeline", lifeline], ["LIHEAP", liheap]]) {
    const period = activePeriod(rules, asOf);
    for (const item of period?.unverified || []) openTodos.push(`${label} ${period.name}: ${item}`);
  }
  check(findings, openTodos.length === 0, "Active rules have zero open TODOs", [], openTodos);
  return findings;
}

export function loadFixture(path) {
  const fixture = JSON.parse(readFileSync(path, "utf8"));
  if (!fixture.fixture || !fixture.label) throw new Error(`${path} is not a labeled fixture.`);
  return fixture;
}

export function loadFixtureSources() {
  return {
    dcfText: loadFixture(FIXTURES.dcfAppendixA1).body,
    liheapText: loadFixture(FIXTURES.flLiheapPlan).body,
    hhsHtml: loadFixture(FIXTURES.hhsPovertyGuidelines).body,
  };
}

async function fetchBuffer(url) {
  const response = await fetch(url, {
    redirect: "follow",
    headers: { "user-agent": UA, accept: "*/*" },
    signal: AbortSignal.timeout(45000),
  });
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

export async function fetchLiveSources() {
  const [dcfPdf, liheapPdf, hhsHtml] = await Promise.all([
    fetchBuffer(SOURCES.dcfAppendixA1),
    fetchBuffer(SOURCES.flLiheapPlan),
    fetchBuffer(SOURCES.hhsPovertyGuidelines),
  ]);
  return {
    dcfText: extractPdfText(dcfPdf),
    liheapText: extractPdfText(liheapPdf),
    hhsHtml: hhsHtml.toString("utf8"),
  };
}

export function verifyFromTexts({ dcfText, liheapText, hhsHtml, asOf = "2026-12-28" }) {
  const dcf = parseDcfAppendixA1(dcfText);
  const plan = parseLiheapPlan(liheapText);
  const fpg = parseHhsPovertyGuidelines(hhsHtml);
  const findings = compareActiveRules({
    snap: loadRules("snap-fl"),
    liheap: loadRules("liheap-fl"),
    wic: loadRules("wic-fl"),
    lifeline: loadRules("lifeline"),
    dcf, plan, fpg, asOf,
  });
  return { dcf, plan, fpg, findings, drift: findings.filter((item) => !item.ok) };
}

function printReport(mode, result) {
  console.log(`Rule verification (${mode})`);
  console.log(`  DCF Appendix A-1 200% sizes 1-8: ${result.dcf.florida_gross_limit_200.by_size.join(", ")} +${result.dcf.florida_gross_limit_200.each_additional}`);
  console.log(`  LIHEAP heating ${result.plan.heating.minimum}-${result.plan.heating.maximum}; cooling ${result.plan.cooling.minimum}-${result.plan.cooling.maximum}; crisis max ${result.plan.crisis_maximum}`);
  console.log(`  HHS 2026 FPG size 1 $${result.fpg.by_size[0].toLocaleString("en-US")}; +$${result.fpg.each_additional.toLocaleString("en-US")} after size 8`);
  for (const item of result.findings) {
    const mark = item.ok ? "OK   " : "DRIFT";
    if (!item.ok) console.log(`${mark} ${item.label}: expected ${JSON.stringify(item.expected)} but rules have ${JSON.stringify(item.actual)}`);
  }
  if (result.drift.length) {
    console.log(`FAILED: ${result.drift.length} drift finding(s) out of ${result.findings.length} checks.`);
    return 1;
  }
  console.log(`PASS: ${result.findings.length} checks matched the official sources.`);
  return 0;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const fixtures = process.argv.includes("--fixtures");
  try {
    const texts = fixtures ? loadFixtureSources() : await fetchLiveSources();
    const result = verifyFromTexts(texts);
    process.exit(printReport(fixtures ? "labeled fixtures" : "live official URLs", result));
  } catch (error) {
    console.error(`FAILED: ${error.message}`);
    process.exit(1);
  }
}
