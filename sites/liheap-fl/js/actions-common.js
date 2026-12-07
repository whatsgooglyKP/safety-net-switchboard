// The actions this program site offers, shared by the page (site-actions.js) and the
// bridge other agent sites use (bridge/bridge-actions.js). Every action only reads:
// a screening is arithmetic on published rules, and nothing is stored or sent on.
import { Program } from "./program.js";
import { loadRules, rulesSummary, todayIso, FIELD_SCHEMAS } from "./screener-kit.js";

const RULES_URL = new URL("../rules.json", import.meta.url).href;
let rulesPromise = null;

/** The site's rules, loaded once from its own origin. */
export function siteRules() {
  rulesPromise ||= loadRules(RULES_URL).catch((error) => { rulesPromise = null; throw error; });
  return rulesPromise;
}

/**
 * The action definitions. The bridge passes availability "bridge" and its callers.
 *
 * :param policy: {availability, callerOrigins} for the bridge, or {} for the page.
 * :return: The definitions to register.
 */
export function programActions(policy = {}) {
  return [
    {
      name: "get_program_rules",
      description: "Read this program's rules in effect today: who it is for, the income limits by household size, what it gives, how to apply, the official sources with their effective dates, and any value still marked unverified. Changes nothing. Call it before answering about limits, dates or how to apply.",
      effect: "read",
      inputSchema: { type: "object", additionalProperties: false, properties: { as_of: FIELD_SCHEMAS.as_of } },
      execute: async (args) => rulesSummary(await siteRules(), args.as_of || todayIso()),
      ...policy,
    },
    {
      name: "check_eligibility",
      description: "Screen one household with this program's published rules, using the site's own fixed calculation, never a guess. Pass only the numbers in the schema; never names, addresses, phone numbers or case numbers. Returns status (likely_eligible, may_be_eligible, likely_not_eligible or cannot_tell), headline, reasons, any estimate, next steps and sources, or ok false with a reason. Changes nothing.",
      effect: "read",
      inputSchema: Program.checkSchema,
      execute: async (args) => Program.screen(await siteRules(), args),
      ...policy,
    },
    ...Program.extraActions.map((definition) => ({ ...definition, ...policy })),
  ];
}
