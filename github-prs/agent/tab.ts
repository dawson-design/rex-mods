// The agents' tabs in Rex: one for each PR they review or revise.

import type { Badge } from "../pulls/list.ts";
import { type Opened, type Pull, type PullId, shortRepo, type ToReview } from "../pulls/pull.ts";

// What an agent says it's doing, in Rex's own words for it.
export const AGENT_STATES = ["idle", "working", "blocked", "done", "error"] as const;
export type AgentState = (typeof AGENT_STATES)[number];
export type Tab = Readonly<{ id: string; label: string; agent: AgentState | null }>;

// What the list can do with an agent for a PR. waiting: another PR is being set up.
export type AgentAction = "start" | "resume" | "starting" | "waiting";

type Named = Pick<Pull, "reason" | "repo" | "number">;

// Agents review other people's PRs, and revise the person's own once they have feedback.
export const verb = ({ reason }: Named) => (reason === "opened" ? "Revise" : "Review");
export const canStart = (item: Pick<ToReview, "reason"> | Pick<Opened, "reason" | "feedback">) =>
  item.reason === "review" || item.feedback;

// An agent's tab is found again by its name, so nothing about it has to be saved.
export const tabName = (item: Named) => `${verb(item)} ${shortRepo(item.repo)}#${item.number}`;
export const isAgentTab = (label: string) => /^(Review|Revise) .+#\d+$/.test(label);
export const findTab = (tabs: readonly Tab[], item: Named) =>
  tabs.find(({ label }) => label === tabName(item));

// null for a PR you opened that has no feedback.
export function agentAction(
  item: Pull,
  tabs: readonly Tab[],
  preparing: PullId | null,
): AgentAction | null {
  if (!canStart(item)) return null;
  if (findTab(tabs, item)) return "resume";
  if (preparing === item.id) return "starting";
  return preparing ? "waiting" : "start";
}

export function actionLabel(item: Pull, action: AgentAction) {
  if (action === "resume") return "Resume";
  return action === "starting" ? "Starting" : verb(item);
}

const DOING: Readonly<Partial<Record<AgentState, Badge>>> = {
  working: { text: "Agent working", tone: "agent" },
  blocked: { text: "Agent needs you", tone: "warn" },
  done: { text: "Agent done", tone: "agent" },
  error: { text: "Agent failed", tone: "bad" },
};

// What the agent says it's doing. Otherwise Revise, and anything under way, so they can be found
// without pointing at the row, which shows the button.
export function agentBadge(
  item: Pull,
  tabs: readonly Tab[],
  action: AgentAction | null,
  pointedAt: boolean,
): Badge | null {
  const state = findTab(tabs, item)?.agent;
  const doing = state && DOING[state];
  if (doing) return doing;
  if (!action || pointedAt) return null;
  const underWay = action === "resume" || action === "starting";
  return item.reason === "opened" || underWay
    ? { text: actionLabel(item, action), tone: "agent" }
    : null;
}
