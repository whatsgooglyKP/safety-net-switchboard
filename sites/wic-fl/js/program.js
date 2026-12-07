// This program's screening logic. The kit's thresholdScreen reads rules.screen in
// rules.json, so most programs only edit rules.json and the ACCEPTS list below.
import { thresholdScreen, schemaFor, crossCheck } from "./screener-kit.js";

/** The shared fields this program needs. The navigator never sends it any others. */
const ACCEPTS = ["household_size","expected_babies","monthly_gross_income","pregnant_women","new_moms","children_under_5","current_benefits","as_of"];
const REQUIRED = ["household_size","monthly_gross_income"];

export const Program = {
  accepts: { check_eligibility: ACCEPTS },
  checkSchema: schemaFor(ACCEPTS, REQUIRED),
  screen(rules, input) {
    return crossCheck(input) || thresholdScreen(rules, input);
  },
  extraActions: [],
};
