// Which icon a PR's row starts with (row.tsx): its most pressing state, from its agent tab, checks,
// merge state and reviews. The badges beside it give the detail.

import type { AgentState } from "../../shared/agents/tabs.ts";
import type { Look } from "../../shared/screen/signals/SignalIcon.tsx";
import { isApproved } from "./list.ts";
import type { Pull } from "./pull.ts";

/**
 * A PR's icon, each after the Octicon GitHub shows for that state: the first of these that applies.
 * 1. Its agent needs the person: waiting.
 * 2. Its agent is working: working.
 * 3. Its agent failed, it has conflicts, or checks are failing: failing.
 * 4. Changes were requested: changes.
 * 5. Checks are running: pending.
 * 6. Someone approved the person's PR: approved.
 * 7. Someone asked the person to review it: review.
 * 8. It's a draft: draft.
 * 9. Otherwise, such as the person's PR waiting on reviewers: open.
 * @param agent what the agent in the PR's tab says it's doing, or null with no tab or no word.
 */
export function lookOf(item: Pull, agent: AgentState | null): Look {
  if (agent === "blocked") return "waiting";
  if (agent === "working") return "working";
  const failing = agent === "error" || item.merge === "conflicts" || item.checks.kind === "failing";
  if (failing) return "failing";
  if (item.merge === "changes-requested") return "changes";
  if (item.checks.kind === "pending") return "pending";
  if (isApproved(item)) return "approved";
  if (item.reason === "review") return "review";
  return item.merge === "draft" ? "draft" : "open";
}
