// Registers this program site's actions with the agent runtime on its own page.
// agent-manifest.json loads this module through "actions.module". Only the names in
// "actions.agentTools" become model tools, called website_<name>.
import { programActions } from "./js/actions-common.js";

/** Register every action. :param actions: The runtime registry facade. */
export function registerActions(actions) {
  for (const definition of programActions()) actions.register(definition);
}
