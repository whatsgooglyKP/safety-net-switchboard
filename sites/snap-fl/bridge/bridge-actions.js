// The actions this program site shares with other agent sites, through its action
// bridge. They run here, in a hidden frame on this site's origin, with this site's own
// rules and code, so a caller's model can never change the math.
//
// callerOrigins is "*": every action only reads, returns facts from public rules, and
// stores nothing, so any navigator, nonprofit or directory may call it. A program that
// ever adds a write must list exact origins for it instead.
import { programActions } from "../js/actions-common.js";

/** Every site on the web. Reads only. */
const EVERY_SITE = ["*"];

/** Register the shared reads. :param actions: The runtime registry facade. */
export function registerActions(actions) {
  for (const definition of programActions({ availability: "bridge", callerOrigins: EVERY_SITE })) {
    actions.register(definition);
  }
}
