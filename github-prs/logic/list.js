// What the inbox list shows: which items, and the badges and times on them. It
// does no I/O, so it can be tested on its own.

export const VIEWS = {
  review: { label: "All", empty: "No PRs are waiting for your review.", has: (item) => item.reason === "review" },
  tagged: { label: "Tagged", empty: "No PRs ask for your review by name.", has: (item) => item.reason === "review" && item.tagged },
  opened: { label: "My PRs", empty: "You have no open PRs.", has: (item) => item.reason === "opened" },
};

function matches(item, words) {
  const text = [`${item.repo}#${item.number}`, item.title, item.author ?? "", ...item.labels].join(" ").toLowerCase();
  return words.every((word) => text.includes(word));
}

export function listed(items, view, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((item) => VIEWS[view].has(item) && matches(item, words));
}

// Only what sets an item apart gets a badge, so the usual PR, checks passed and
// waiting for a review, has none.
const MERGE_BADGE = {
  draft: { text: "Draft", tone: "quiet" },
  conflicts: { text: "Conflicts", tone: "bad" },
  "changes-requested": { text: "Changes requested", tone: "warn" },
};
const CHECKS_TONE = { failing: "bad", pending: "warn", neutral: "quiet" };

export function badges(item) {
  const { kind, count } = item.checks;
  const checks = CHECKS_TONE[kind] && { text: `${count} ${kind}`, tone: CHECKS_TONE[kind] };
  const approved = item.reason === "opened" && item.reviews.some((r) => r.state === "APPROVED") && { text: "Approved", tone: "good" };
  return [MERGE_BADGE[item.merge], approved, checks].filter(Boolean);
}

// GitHub's own blues, for the highlighted row and the dot on a new one. A layout can use
// one theme in both light and dark mode, so the background decides.
export const githubBlue = (background) =>
  parseInt(background.slice(3, 5), 16) > 127 ? { strong: "#0969da", row: "#ddf4ff" } : { strong: "#1f6feb", row: "#388bfd1a" };

export const byDependabot = (item) => item.author === "dependabot";

const UNITS = [["day", 24 * 60 * 60 * 1000], ["hour", 60 * 60 * 1000], ["minute", 60 * 1000]];

export function ago(updatedAt, now) {
  const ms = now - Date.parse(updatedAt);
  const [unit, size] = UNITS.find(([, length]) => ms >= length) ?? [];
  if (!unit) return "just now";
  const n = Math.floor(ms / size);
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
}
