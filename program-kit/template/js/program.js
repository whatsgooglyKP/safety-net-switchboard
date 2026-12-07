// This program's screening logic. The kit's thresholdScreen reads rules.screen in
// rules.json, so most programs only edit rules.json and the ACCEPTS list below.
import { thresholdScreen, schemaFor, crossCheck } from "./screener-kit.js";

/** The shared fields this program needs. The navigator never sends it any others. */
const ACCEPTS = {{ACCEPTS_JSON}};
const REQUIRED = {{REQUIRED_JSON}};

export const Program = {
  accepts: { check_eligibility: ACCEPTS },
  checkSchema: schemaFor(ACCEPTS, REQUIRED),
  screen(rules, input) {
    return crossCheck(input) || thresholdScreen(rules, input);
  },
  extraActions: [],
};
