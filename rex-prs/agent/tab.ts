// The agent's tabs in Rex: one for each PR it reviews or revises.

import { agentReporting } from "../../shared/agents/agents.ts";
import type { AgentState, Tab } from "../../shared/agents/tabs.ts";
import type { Badge } from "../pulls/list.ts";
import type { Opened, Pull, PullId, ToReview } from "../pulls/pull.ts";

// What the list can do with the agent for a PR. waiting: another PR is being set up.
export type AgentAction = "start" | "resume" | "starting" | "waiting";

type Named = Pick<Pull, "reason" | "repo" | "number">;

// The agent reviews other people's PRs, and revises the person's own once they have feedback.
export const verb = ({ reason }: Named) => (reason === "opened" ? "Revise" : "Review");
export const canStart = (item: Pick<ToReview, "reason"> | Pick<Opened, "reason" | "feedback">) =>
  item.reason === "review" || item.feedback;

// The agent's tab is found again by its name, so nothing about it has to be saved. The name holds the
// repo's owner, as GitHub's own references do, so PRs in two repos with the same name, such as
// acme/api#12 and other/api#12, get a tab each.
export const tabName = (item: Named) => `${verb(item)} ${item.repo}#${item.number}`;
export const isAgentTab = (label: string) => /^(Review|Revise) .+#\d+$/.test(label);
export const findTab = (tabs: readonly Tab[], item: Named) =>
  tabs.find(({ label }) => label === tabName(item));

// null for a PR you opened that has no feedback and no open tab. A tab stays open after its
// PR's feedback is answered, and can still be returned to.
export function agentAction(
  item: Pull,
  tabs: readonly Tab[],
  preparing: PullId | null,
): AgentAction | null {
  if (findTab(tabs, item)) return "resume";
  if (!canStart(item)) return null;
  if (preparing === item.id) return "starting";
  return preparing ? "waiting" : "start";
}

// Why asking for the agent does nothing now, or null when it goes ahead. name: the agent's.
export function whyNot(action: AgentAction | null, name: string): string | null {
  switch (action) {
    case null:
      return `This PR has no feedback for ${name} to work on yet.`;
    case "starting":
      return `${name} is already starting on this PR.`;
    case "waiting":
      return `${name} is starting on another PR. Try again once it has.`;
    case "start":
    case "resume":
      return null;
  }
}

export function actionLabel(item: Pull, action: AgentAction): string {
  switch (action) {
    case "resume":
      return "Go to";
    case "starting":
      return "Starting";
    case "start":
    case "waiting":
      return verb(item);
  }
}

// What the agent says it's doing, by the name it reports under. An agent that reports none shows
// no badge for it.
function doing(state: AgentState | null, app: string | null): Badge | null {
  const name = agentReporting(app);
  if (!name) return null;
  switch (state) {
    case "working":
      return { text: `${name}'s working`, tone: "agent" };
    case "blocked":
      return { text: `${name} needs you`, tone: "warn" };
    case "done":
      return { text: `${name}'s done`, tone: "agent" };
    case "error":
      return { text: `${name} failed`, tone: "bad" };
    case "idle":
    case null:
      return null;
  }
}

// A PR with a tab says what its agent is doing there, or that the tab is there when the agent is
// idle or says nothing, whether or not the row is pointed at: the row makes it a link to the tab.
// Otherwise Revise, and a start under way, so they can be found without pointing at the row,
// which shows the button. name: the agent the settings choose, for a tab whose agent doesn't say
// who it is.
export function agentBadge(
  item: Pull,
  tabs: readonly Tab[],
  action: AgentAction | null,
  pointedAt: boolean,
  name: string,
): Badge | null {
  const tab = findTab(tabs, item);
  if (tab) {
    const said = doing(tab.agent, tab.app);
    return said ?? { text: `${agentReporting(tab.app) ?? name}'s tab`, tone: "agent" };
  }
  if (!action || pointedAt) return null;
  return item.reason === "opened" || action === "starting"
    ? { text: actionLabel(item, action), tone: "agent" }
    : null;
}
