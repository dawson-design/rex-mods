// Claude's tabs in Rex: one for each PR it reviews or revises.

import type { ClaudeState, Tab } from "../../shared/claude/tabs.ts";
import type { Badge } from "../pulls/list.ts";
import type { Opened, Pull, PullId, ToReview } from "../pulls/pull.ts";

// What the list can do with Claude for a PR. waiting: another PR is being set up.
export type ClaudeAction = "start" | "resume" | "starting" | "waiting";

type Named = Pick<Pull, "reason" | "repo" | "number">;

// Claude reviews other people's PRs, and revises the person's own once they have feedback.
export const verb = ({ reason }: Named) => (reason === "opened" ? "Revise" : "Review");
export const canStart = (item: Pick<ToReview, "reason"> | Pick<Opened, "reason" | "feedback">) =>
  item.reason === "review" || item.feedback;

// Claude's tab is found again by its name, so nothing about it has to be saved. The name holds the
// repo's owner, as GitHub's own references do, so PRs in two repos with the same name, such as
// acme/api#12 and other/api#12, get a tab each.
export const tabName = (item: Named) => `${verb(item)} ${item.repo}#${item.number}`;
export const isClaudeTab = (label: string) => /^(Review|Revise) .+#\d+$/.test(label);
export const findTab = (tabs: readonly Tab[], item: Named) =>
  tabs.find(({ label }) => label === tabName(item));

// null for a PR you opened that has no feedback and no open tab. A tab stays open after its
// PR's feedback is answered, and can still be returned to.
export function claudeAction(
  item: Pull,
  tabs: readonly Tab[],
  preparing: PullId | null,
): ClaudeAction | null {
  if (findTab(tabs, item)) return "resume";
  if (!canStart(item)) return null;
  if (preparing === item.id) return "starting";
  return preparing ? "waiting" : "start";
}

// Why asking for Claude does nothing now, or null when it goes ahead.
export function whyNot(action: ClaudeAction | null): string | null {
  switch (action) {
    case null:
      return "This PR has no feedback for Claude to work on yet.";
    case "starting":
      return "Claude is already starting on this PR.";
    case "waiting":
      return "Claude is starting on another PR. Try again once it has.";
    case "start":
    case "resume":
      return null;
  }
}

export function actionLabel(item: Pull, action: ClaudeAction): string {
  switch (action) {
    case "resume":
      return "Resume";
    case "starting":
      return "Starting";
    case "start":
    case "waiting":
      return verb(item);
  }
}

const DOING: Readonly<Partial<Record<ClaudeState, Badge>>> = {
  working: { text: "Claude's working", tone: "claude" },
  blocked: { text: "Claude needs you", tone: "warn" },
  done: { text: "Claude's done", tone: "claude" },
  error: { text: "Claude failed", tone: "bad" },
};

// What Claude says it's doing. Otherwise Revise, and anything under way, so they can be found
// without pointing at the row, which shows the button.
export function claudeBadge(
  item: Pull,
  tabs: readonly Tab[],
  action: ClaudeAction | null,
  pointedAt: boolean,
): Badge | null {
  const state = findTab(tabs, item)?.claude;
  const doing = state && DOING[state];
  if (doing) return doing;
  if (!action || pointedAt) return null;
  const underWay = action === "resume" || action === "starting";
  return item.reason === "opened" || underWay
    ? { text: actionLabel(item, action), tone: "claude" }
    : null;
}
