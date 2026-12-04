// The inbox's pure core: which searches run, how their output becomes items,
// which items are new, what to announce, and how the selection moves. It
// does no I/O, so it can be tested on its own.

import { MERGE_FIELDS, PULL_FIELDS, parsePull } from "./pull.js";

export const REFRESH_MS = 2 * 60 * 1000;
export const LIMIT = 100;
export const REASON = { review: "Review", opened: "My PR" };
export const shortRepo = (repo) => repo.split("/").pop();

const UTC_TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
const MAX_MARKS = 2000;

// In this order: a PR both searches return keeps the first one's reason.
const SEARCHES = [
  { reason: "review", filter: "is:pr review-requested:@me", fields: `${PULL_FIELDS} ${MERGE_FIELDS}` },
  { reason: "opened", filter: "is:pr author:@me", fields: PULL_FIELDS },
];
const ITEM_FIELDS = "number title url updatedAt repository { nameWithOwner } author { login } labels(first: 10) { nodes { name } }";

// GitHub gives up on a request after about ten seconds. Together the two searches take
// about eight, so each gets a request of its own.
export const FEED_QUERIES = SEARCHES.map(({ reason, filter, fields }) => `query { viewer { login }
  ${reason}: search(type: ISSUE, first: ${LIMIT}, query: "is:open ${filter} sort:updated-desc") { nodes {
    ... on PullRequest { ${ITEM_FIELDS} ${fields} }
  } }
}`);

// A failure the panel shows as is.
export class FeedError extends Error {}

function parseData(stdout) {
  try { return JSON.parse(stdout)?.data; } catch { throw new FeedError("gh printed something that is not JSON."); }
}

// outputs: what gh printed for each of FEED_QUERIES.
export function parseFeed(outputs, host) {
  const data = Object.assign({}, ...outputs.map(parseData));
  const me = data.viewer?.login;
  if (typeof me !== "string") throw new FeedError("gh did not say who is signed in.");
  const lists = SEARCHES.map(({ reason }) => {
    const nodes = data[reason]?.nodes;
    if (!Array.isArray(nodes)) throw new FeedError("gh printed a search result that is not a list.");
    return nodes.map((node) => ({ ...parseItem(node, reason, host), ...parsePull(node, me) }));
  });
  return { items: mergeFeeds(lists), truncated: lists.some((l) => l.length >= LIMIT) };
}

// The panel opens item links, so only links on the host get in.
const onHost = (url, host) => typeof url === "string" && url.startsWith(`https://${host}/`);

function parseItem(node, reason, host) {
  const repo = node?.repository?.nameWithOwner, number = node?.number;
  const readable = typeof repo === "string" && Number.isSafeInteger(number) && number > 0
    && typeof node.title === "string" && UTC_TIMESTAMP.test(node.updatedAt) && onHost(node.url, host);
  if (!readable) throw new FeedError(`gh returned a search result this panel cannot read (${repo ?? "unknown repo"}#${number ?? "?"}).`);
  return {
    id: `${repo}#${number}`, reason, repo, number, title: node.title, url: node.url, updatedAt: node.updatedAt, draft: node.isDraft === true,
    author: node.author?.login ?? null,
    labels: (node.labels?.nodes ?? []).map((l) => l.name),
  };
}

// Newest activity first. UTC timestamps in one format sort as strings.
function mergeFeeds(lists) {
  const byId = new Map();
  for (const item of lists.flat()) if (!byId.has(item.id)) byId.set(item.id, item);
  return [...byId.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

// `marks` maps an item id to { at, state }: the item's updatedAt when the
// person marked it, and "seen" (no longer new, still listed) or "done"
// (handled, hidden). Any later activity on the item makes it new again.
const STATES = new Set(["seen", "done"]);
export const status = (item, marks) => (marks[item.id]?.at === item.updatedAt ? marks[item.id].state : "new");
export const isNew = (item, marks) => status(item, marks) === "new";

export const markItems = (marks, items, state) =>
  ({ ...marks, ...Object.fromEntries(items.map((i) => [i.id, { at: i.updatedAt, state }])) });

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// The stored "marks" text, or the older seen-only map (id → updatedAt) while no
// marks are stored, as { marks, intact }. Unreadable marks are left out, which
// shows their items as new, and intact is false so the caller can keep the text
// before saving over it.
export function parseStoredMarks(marksText, seenText) {
  if (marksText !== null) return readEach(parseJson(marksText), toMark);
  if (seenText !== null) return readEach(parseJson(seenText), (at) => toMark({ at, state: "seen" }));
  return { marks: {}, intact: true };
}

const parseJson = (text) => { try { return JSON.parse(text); } catch { return undefined; } };
const toMark = (m) => (isRecord(m) && UTC_TIMESTAMP.test(m.at) && STATES.has(m.state) ? { at: m.at, state: m.state } : null);

function readEach(stored, read) {
  if (!isRecord(stored)) return { marks: {}, intact: false };
  const marks = Object.fromEntries(Object.entries(stored).map(([id, value]) => [id, read(value)]).filter(([, mark]) => mark !== null));
  return { marks, intact: Object.keys(marks).length === Object.keys(stored).length };
}

// A mark outlives any refresh that misses its item (a search limit, a bad
// response). Storage stays bounded by dropping the marks with the oldest
// activity once more than MAX_MARKS are kept; shown items keep theirs.
export function forgetStale(marks, items) {
  const shown = new Set(items.map((i) => i.id));
  const listed = Object.entries(marks).filter(([id]) => shown.has(id));
  const others = Object.entries(marks).filter(([id]) => !shown.has(id)).sort(([, a], [, b]) => b.at.localeCompare(a.at));
  return Object.fromEntries([...listed, ...others.slice(0, Math.max(0, MAX_MARKS - listed.length))]);
}

const REVIEWED = { APPROVED: "approved", CHANGES_REQUESTED: "requested changes on" };

// What there is to announce about the items, as { key, title, body }, where the key
// changes with each thing worth saying. The person's own pushes and comments
// update a PR they opened, so only reviews of it are announced.
export const announcements = (items) => items.flatMap((item) => {
  const name = `${shortRepo(item.repo)}#${item.number}`;
  if (item.reason !== "opened") return [{ key: `${item.id}@${item.updatedAt}`, title: `${REASON[item.reason]} · ${name}`, body: item.title }];
  return item.reviews.map(({ by, state, at }) => ({ key: `${item.id}@${at}@${by}`, title: `${by} ${REVIEWED[state] ?? "reviewed"} ${name}`, body: item.title }));
});

// Announcements about new items that were not made before.
export const arrivals = (shownBefore, current, marks) =>
  announcements(current.filter((i) => isNew(i, marks))).filter((a) => !shownBefore.has(a.key));

// The selection is an item id, so it stays on its item when the list reorders.
// With nothing selected, a move either way starts at the first item.
export function moveSelection(list, id, delta) {
  const at = list.findIndex((i) => i.id === id);
  return list[Math.max(0, Math.min(at + delta, list.length - 1))]?.id ?? null;
}

// After an item is marked seen it moves to the Seen section; the selection
// goes on to the item listed after it, or before it at the end.
export function selectionAfter(list, id) {
  const at = list.findIndex((i) => i.id === id);
  return (list[at + 1] ?? list[at - 1])?.id ?? null;
}

export function ghFailure({ code, stdout, stderr }, host) {
  const text = `${stderr}\n${stdout}`.trim();
  if (code === 127) return "gh is not installed or not on PATH.";
  if (/rate limit/i.test(text)) return "GitHub's rate limit was reached. Try again in a few minutes.";
  if (/auth login|HTTP 401|bad credentials/i.test(text)) return `gh is not signed in to ${host}. Run: gh auth login --hostname ${host}`;
  return text.split("\n")[0] || `gh exited with code ${code}.`;
}
