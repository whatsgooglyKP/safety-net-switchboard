// Registers the navigator's own page actions with the agent runtime.
// agent-manifest.json loads this module through "actions.module". The page's answers
// are read only through these actions, so the assistant never sees the ZIP code, and
// it can fill the form but never start the check: the visitor presses the button.
import { Switchboard } from "./js/switchboard.js";

const COUNT = { type: "integer", minimum: 0, maximum: 20 };
const DOLLARS = { type: "number", minimum: 0, maximum: 100000 };

/** Register every navigator action. :param actions: The runtime registry facade. */
export function registerActions(actions) {
  actions.register({
    name: "get_household_facts",
    description: "Read the household answers the visitor typed in the page's form: household size, monthly income from work and other income, costs, who is pregnant or under 5, and benefits they get now. Never includes the ZIP code. Changes nothing. Call it before asking a program site anything, and again in each turn that needs it: the visitor can also change the form.",
    effect: "read",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    execute: () => Switchboard.page.householdFacts(),
  });
  actions.register({
    name: "get_switchboard_results",
    description: "Read the latest results the page's own check got from each program site: status, headline, reasons, any estimate, the rules period and next steps, plus the page's plan. Changes nothing. Call it before explaining results or suggesting what to apply for first.",
    effect: "read",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    execute: () => Switchboard.page.results(),
  });
  actions.register({
    name: "get_program_directory",
    description: "Read the four program sites this page works with: each one's name, its page link, its agent network tool, and the only fields it may receive. Changes nothing. Call it before asking a program site, and to give the visitor a program's link.",
    effect: "read",
    inputSchema: { type: "object", additionalProperties: false, properties: {} },
    execute: () => Switchboard.page.directory(),
  });
  actions.register({
    name: "fill_household_form",
    description: "Call it only when the visitor asks you to fill in the form with answers they gave in the chat. Puts those answers in the page's form, which the visitor can see and change. It does not start the check; tell the visitor to press Check my programs. Returns the form's answers.",
    effect: "write",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        household_size: { type: "integer", minimum: 1, maximum: 20, description: "People who live together and share food, not counting unborn babies." },
        monthly_earned_income: { ...DOLLARS, description: "Monthly pay from work before taxes, in dollars." },
        monthly_other_income: { ...DOLLARS, description: "Other monthly income before taxes, in dollars." },
        has_elderly_or_disabled: { type: "boolean", description: "Someone is 60 or older or has a disability." },
        pregnant_women: { ...COUNT, description: "How many are pregnant." },
        expected_babies: { ...COUNT, description: "Unborn babies expected." },
        new_moms: { ...COUNT, description: "How many had a baby in the last 12 months." },
        children_under_5: { ...COUNT, description: "Children under 5." },
        monthly_housing_cost: { ...DOLLARS, description: "Monthly rent or mortgage, in dollars." },
        monthly_dependent_care: { ...DOLLARS, description: "Monthly child or dependent care, in dollars." },
        monthly_medical_costs_elderly_disabled: { ...DOLLARS, description: "Monthly medical costs of someone 60+ or disabled, in dollars." },
        pays_heating_or_cooling: { type: "boolean", description: "They pay their own heating or cooling bill." },
        current_benefits: { type: "array", maxItems: 6, items: { type: "string", enum: ["snap", "medicaid", "ssi", "tanf", "public_housing", "veterans_pension"] }, description: "Benefits someone gets now." },
      },
    },
    execute: (args) => Switchboard.page.setAnswers(args),
  });
}
