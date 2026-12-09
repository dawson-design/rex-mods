// What the list shows: which PRs, the badges and times on them, and where the highlight goes.

import type { View } from "../state.ts";
import type { Checks, Merge, Pull, PullId } from "./pull.ts";

type ViewRules = Readonly<{ label: string; empty: string; has: (item: Pull) => boolean }>;

export const VIEWS: Readonly<Record<View, ViewRules>> = {
  review: {
    label: "All",
    empty: "No PRs are waiting for your review.",
    has: (item) => item.reason === "review",
  },
  tagged: {
    label: "Tagged",
    empty: "No PRs ask for your review by name.",
    has: (item) => item.reason === "review" && item.tagged,
  },
  opened: {
    label: "My PRs",
    empty: "You have no open PRs.",
    has: (item) => item.reason === "opened",
  },
};
export const VIEW_ORDER: readonly View[] = ["review", "tagged", "opened"];

function matches(item: Pull, words: readonly string[]) {
  const name = `${item.repo}#${item.number}`;
  const text = [name, item.title, item.author ?? "", ...item.labels].join(" ").toLowerCase();
  return words.every((word) => text.includes(word));
}

export function listed(items: readonly Pull[], view: View, query: string) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => VIEWS[view].has(item) && matches(item, words));
}

export type Badge = Readonly<{ text: string; tone: "bad" | "warn" | "good" | "quiet" | "agent" }>;

// Only what sets a PR apart gets a badge, so the usual one, checks passed and waiting for a
// review, has none.
const MERGE_BADGE: Readonly<Partial<Record<Merge, Badge>>> = {
  draft: { text: "Draft", tone: "quiet" },
  conflicts: { text: "Conflicts", tone: "bad" },
  "changes-requested": { text: "Changes requested", tone: "warn" },
};
const CHECKS_TONE: Readonly<Partial<Record<Checks["kind"], Badge["tone"]>>> = {
  failing: "bad",
  pending: "warn",
  neutral: "quiet",
};
const APPROVED: Badge = { text: "Approved", tone: "good" };

/** Whether someone approved a PR the person opened. */
export const isApproved = (item: Pull) =>
  item.reason === "opened" && item.reviews.some(({ state }) => state === "APPROVED");

export function badges(item: Pull): Badge[] {
  const { kind, count } = item.checks;
  const merge = MERGE_BADGE[item.merge];
  const tone = CHECKS_TONE[kind];
  return [
    ...(merge ? [merge] : []),
    ...(isApproved(item) ? [APPROVED] : []),
    ...(tone ? [{ text: `${count} ${kind}`, tone }] : []),
  ];
}

export const byDependabot = (item: Pick<Pull, "author">) => item.author === "dependabot";

const UNITS = [
  ["day", 24 * 60 * 60 * 1000],
  ["hour", 60 * 60 * 1000],
  ["minute", 60 * 1000],
] as const;

export function ago(updatedAt: string, now: number) {
  const ms = now - Date.parse(updatedAt);
  const unit = UNITS.find(([, length]) => ms >= length);
  if (!unit) return "just now";
  const n = Math.floor(ms / unit[1]);
  return `${n} ${unit[0]}${n === 1 ? "" : "s"} ago`;
}

type Rows = readonly Readonly<{ id: PullId }>[];

// With nothing highlighted, a move either way starts at the first row.
export function moveSelection(rows: Rows, id: PullId | null, delta: number) {
  const at = rows.findIndex((row) => row.id === id);
  return rows[Math.max(0, Math.min(at + delta, rows.length - 1))]?.id ?? null;
}

// Where the highlight goes once this row is dealt with: the next row, or the one before at the end.
export function selectionAfter(rows: Rows, id: PullId) {
  const at = rows.findIndex((row) => row.id === id);
  return (rows[at + 1] ?? rows[at - 1])?.id ?? null;
}
