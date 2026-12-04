// What the screen shows for a given state. It does no I/O, so it can be tested on its own.

import { LIMIT, isNew, shortRepo, status } from "./logic/feed.js";
import { VIEWS, ago, badges, byDependabot, listed } from "./logic/list.js";
import { canStart, findReviewTab, reviewTabName, untrusted, verb } from "./logic/review.js";

const clock = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

const unacked = ({ feed, marks }) => (feed.kind === "ready" ? feed.items.filter((i) => status(i, marks) !== "done") : []);
export const visible = (state) => listed(unacked(state), state.view, state.query);

export function screenView(state, now) {
  const rows = visible(state);
  return {
    tabs: Object.fromEntries(Object.keys(VIEWS).map((view) => [view, tabView(state, view)])),
    anyNew: rows.some((item) => isNew(item, state.marks)),
    refreshing: state.refreshing,
    rows: rows.map((item) => rowView(item, state, now)),
    note: note(state, rows),
    asking: state.offer === "asking",
    account: state.canSwitch ? state.host : null,
    message: state.message ?? { text: state.feed.kind === "ready" ? `Updated ${clock(state.feed.fetchedAt)}` : "", bad: false },
  };
}

// What Rex shows on the list's own tab, which gets its icon from `app`. OpenTUI throws on
// control characters, which a PR's title can have.
export function tabStatus([latest, ...others]) {
  if (!latest) return { state: "idle", app: "github" };
  const message = others.length > 0 ? `${latest.title} and ${others.length} more` : `${latest.title}: ${latest.body}`;
  return { state: "done", app: "github", message: untrusted(message) };
}

function tabView(state, view) {
  const items = listed(unacked(state), view, "");
  return { label: VIEWS[view].label, count: items.length, fresh: items.some((i) => isNew(i, state.marks)), shown: view === state.view };
}

function rowView(item, state, now) {
  const action = claudeAction(item, state);
  const claude = claudeBadge(item, action, state);
  return {
    id: item.id, repo: shortRepo(item.repo), number: item.number, title: item.title,
    author: item.reason === "opened" || !item.author ? null : { name: byDependabot(item) ? "Dependabot" : item.author, bot: byDependabot(item) },
    fresh: isNew(item, state.marks), badges: claude ? [...badges(item), claude] : badges(item), time: ago(item.updatedAt, now),
    current: item.id === state.current, action,
  };
}

const CLAUDE = {
  working: { text: "Claude's working", tone: "claude" }, blocked: { text: "Claude needs you", tone: "warn" },
  done: { text: "Claude's done", tone: "claude" }, error: { text: "Claude failed", tone: "bad" },
};

// What Claude says it's doing. Otherwise Revise, and anything under way, so they can be found
// without pointing at the row, which shows the button.
function claudeBadge(item, action, { tabs, current }) {
  const doing = CLAUDE[tabs.find((tab) => tab.label === reviewTabName(item))?.claude];
  if (doing) return doing;
  const always = item.reason === "opened" || action?.kind === "resume" || action?.kind === "busy";
  return action && always && item.id !== current ? { text: action.label, tone: "claude" } : null;
}

// null for a PR you opened that has no feedback.
function claudeAction(item, { tabs, preparing }) {
  if (!canStart(item)) return null;
  if (findReviewTab(tabs, item)) return { kind: "resume", label: "Resume" };
  if (preparing === item.id) return { kind: "busy", label: "Starting" };
  return { kind: preparing ? "waiting" : "start", label: verb(item) };
}

function note({ feed, query, view, host }, rows) {
  if (feed.kind === "loading") return `Loading from ${host}…`;
  if (feed.kind === "failed") return `${feed.error} Click Refresh to try again.`;
  if (rows.length === 0) return query.trim() ? `Nothing here matches "${query.trim()}".` : VIEWS[view].empty;
  return feed.truncated ? `Each search lists its ${LIMIT} most recently updated items.` : null;
}
