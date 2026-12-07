import { describe, expect, it } from "bun:test";
import { Failure } from "../../shared/program.ts";
import { announcements, arrivals } from "./arrivals.ts";
import { parseFeed } from "./feed.ts";
import { isNew, parseMarks } from "./marks.ts";
import type { Checks } from "./pull.ts";

const HOST = "ghe.example.com";
const checkStates = (counts: Record<string, number>) =>
  Object.entries(counts).map(([state, count]) => ({ state, count }));

const rollup = (checkRuns: Record<string, number>, statuses: Record<string, number> = {}) => {
  const contexts = {
    checkRunCountsByState: checkStates(checkRuns),
    statusContextCountsByState: checkStates(statuses),
  };
  return { nodes: [{ commit: { statusCheckRollup: { contexts } } }] };
};

const pr = (overrides = {}) => ({
  number: 12,
  title: "Add retries",
  url: `https://${HOST}/acme/api/pull/12`,
  updatedAt: "2026-01-02T03:04:05Z",
  repository: { nameWithOwner: "acme/api" },
  author: { login: "sam" },
  labels: { nodes: [{ name: "ops" }] },
  isDraft: false,
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  reviewDecision: "APPROVED",
  reviewRequests: { nodes: [] },
  latestReviews: { nodes: [] },
  commits: rollup({ SUCCESS: 2 }),
  ...overrides,
});

const ME = "alex";
type Lists = { review?: object[]; opened?: object[] };
// What gh prints for the two requests a refresh makes.
const response = ({ review = [], opened = [] }: Lists) =>
  [
    { viewer: { login: ME }, review: { nodes: review } },
    { viewer: { login: ME }, opened: { nodes: opened } },
  ].map((data) => JSON.stringify({ data }));

const parse = (lists: Lists) => parseFeed(response(lists), HOST).items;
function parseOne(overrides = {}) {
  const [item] = parse({ review: [pr(overrides)] });
  if (item?.reason !== "review") throw new Error("expected a PR to review");
  return item;
}
function parseOpened(overrides = {}) {
  const [item] = parse({ opened: [pr(overrides)] });
  if (item?.reason !== "opened") throw new Error("expected a PR you opened");
  return item;
}

describe("the list of PRs", () => {
  it("has review requests and the PRs you opened, newest first", () => {
    const items = parse({
      review: [pr({ updatedAt: "2026-01-01T00:00:00Z" })],
      opened: [pr({ number: 1, updatedAt: "2026-01-03T00:00:00Z" })],
    });
    expect(items.map((i) => [i.reason, i.number])).toEqual([
      ["opened", 1],
      ["review", 12],
    ]);
  });

  it("has a PR once when you opened it and it also asks for your team's review", () => {
    expect(parse({ review: [pr()], opened: [pr()] }).map((i) => i.reason)).toEqual(["review"]);
  });

  it("says when a search returned as many PRs as it can", () => {
    const full = Array.from({ length: 100 }, (_, i) => pr({ number: i + 1 }));
    expect(parseFeed(response({ review: full }), HOST).truncated).toBe(true);
    expect(parseFeed(response({ review: full.slice(1) }), HOST).truncated).toBe(false);
  });

  it("refuses a link that leads off the GitHub host", () => {
    expect(() => parseOne({ url: "https://evil.example/acme/api/pull/12" })).toThrow(Failure);
  });

  it("reports a response it cannot read instead of showing an empty list", () => {
    const [main = ""] = response({});
    expect(() => parseFeed([main, "<html>"], HOST)).toThrow(Failure);
    expect(() => parseFeed([main, JSON.stringify({ data: null })], HOST)).toThrow(Failure);
  });

  it("names the PR it cannot read", () => {
    expect(() => parseOne({ updatedAt: "yesterday" })).toThrow("acme/api#12");
  });
});

describe("saved marks", () => {
  const saved = { "acme/api#12": { at: "2026-01-02T03:04:05Z", state: "seen" } };
  const { marks } = parseMarks(JSON.stringify(saved));

  it("still hide the New dot on an unchanged PR", () => {
    expect(isNew(parseOne(), marks)).toBe(false);
  });

  it("show the PR as new again after later activity", () => {
    expect(isNew(parseOne({ updatedAt: "2026-01-02T03:04:06Z" }), marks)).toBe(true);
  });
});

describe("who and what a PR is about", () => {
  it("shows the author and labels", () => {
    const item = parseOne({ labels: { nodes: [{ name: "java" }, { name: "ops" }] } });
    expect([item.author, item.labels]).toEqual(["sam", ["java", "ops"]]);
  });

  it("shows a PR whose author's account is gone", () => {
    expect(parseOne({ author: null }).author).toBeNull();
  });

  it("tells a review you are tagged in from one that only asks your team", () => {
    const requests = (...reviewers: object[]) => ({
      reviewRequests: { nodes: reviewers.map((requestedReviewer) => ({ requestedReviewer })) },
    });
    expect(parseOne(requests({}, { login: ME })).tagged).toBe(true);
    expect(parseOne(requests({}, { login: "kim" })).tagged).toBe(false);
  });
});

const review = (state: string, login = "kim", submittedAt = "2026-01-02T03:04:05Z") => ({
  latestReviews: { nodes: [{ state, submittedAt, author: { login } }] },
});

describe("feedback on a PR you opened", () => {
  const feedback = (overrides: object) => parseOpened(overrides).feedback;
  const comment = (login: string, __typename = "User") => ({
    comments: { nodes: [{ author: { __typename, login } }] },
  });

  it("is a review that requests changes or comments", () => {
    expect(feedback(review("CHANGES_REQUESTED"))).toBe(true);
    expect(feedback(review("COMMENTED"))).toBe(true);
    expect(feedback(review("APPROVED"))).toBe(false);
    expect(feedback(review("DISMISSED"))).toBe(false);
    expect(feedback(review("COMMENTED", ME))).toBe(false);
  });

  it("is a person's comment you haven't answered", () => {
    expect(feedback(comment("kim"))).toBe(true);
    expect(feedback(comment(ME))).toBe(false);
    expect(feedback(comment("coverage", "Bot"))).toBe(false);
    expect(feedback({})).toBe(false);
  });
});

describe("announcements", () => {
  const titles = (before: Lists, after: Lists) => {
    const known = new Set(announcements(parse(before)).map((a) => a.key));
    return arrivals(known, parse(after), {}).map(({ title }) => title);
  };
  const LATER = "2026-01-02T04:00:00Z";
  const reviewed = (state: string, login: string) => ({
    opened: [pr({ updatedAt: LATER, ...review(state, login, LATER) })],
  });

  it("announce a new review request", () => {
    expect(titles({}, { review: [pr()] })).toEqual(["Review · api#12"]);
  });

  it.each([
    ["APPROVED", "kim approved api#12"],
    ["CHANGES_REQUESTED", "kim requested changes on api#12"],
    ["COMMENTED", "kim reviewed api#12"],
  ])("announce reviews of a PR you opened: %s", (state, title) => {
    expect(titles({ opened: [pr()] }, reviewed(state, "kim"))).toEqual([title]);
  });

  it("announce each review once", () => {
    expect(titles(reviewed("APPROVED", "kim"), reviewed("APPROVED", "kim"))).toEqual([]);
  });

  it("stay quiet about your own pushes, comments and review replies on a PR you opened", () => {
    expect(titles({ opened: [pr()] }, { opened: [pr({ updatedAt: LATER })] })).toEqual([]);
    expect(titles({ opened: [pr()] }, reviewed("COMMENTED", ME))).toEqual([]);
  });
});

describe("checks on a PR", () => {
  it.each([
    [
      "count skipped checks as passed",
      { SUCCESS: 21, SKIPPED: 2 },
      { kind: "passed", count: 23, total: 23 },
    ],
    [
      "put failures first",
      { FAILURE: 2, IN_PROGRESS: 1, SUCCESS: 20 },
      { kind: "failing", count: 2, total: 23 },
    ],
    [
      "show running checks before passed ones",
      { QUEUED: 1, SUCCESS: 3 },
      { kind: "pending", count: 1, total: 4 },
    ],
    ["show a neutral check as neutral", { NEUTRAL: 1 }, { kind: "neutral", count: 1, total: 1 }],
    [
      "never count a state GitHub adds later as passed",
      { SOMETHING_NEW: 1, SUCCESS: 3 },
      { kind: "neutral", count: 1, total: 4 },
    ],
  ] as [string, Record<string, number>, Checks][])("%s", (_name, counts, expected) => {
    expect(parseOne({ commits: rollup(counts) }).checks).toEqual(expected);
  });

  it("include commit statuses as well as check runs", () => {
    const { checks } = parseOne({ commits: rollup({ SUCCESS: 1 }, { ERROR: 1 }) });
    expect(checks).toEqual({ kind: "failing", count: 1, total: 2 });
  });

  it("show none when the PR has no checks", () => {
    const commits = { nodes: [{ commit: { statusCheckRollup: null } }] };
    expect(parseOne({ commits }).checks).toEqual({ kind: "none", count: 0, total: 0 });
  });
});

describe("merge status of a PR", () => {
  it.each([
    ["ready", {}],
    ["draft", { isDraft: true, mergeable: "CONFLICTING" }],
    ["conflicts", { mergeable: "CONFLICTING", reviewDecision: "REVIEW_REQUIRED" }],
    ["changes-requested", { mergeStateStatus: "BLOCKED", reviewDecision: "CHANGES_REQUESTED" }],
    ["needs-review", { mergeStateStatus: "BLOCKED", reviewDecision: "REVIEW_REQUIRED" }],
    ["blocked", { mergeStateStatus: "BLOCKED" }],
    ["blocked", { mergeStateStatus: "BEHIND" }],
    ["unknown", { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" }],
  ] as [string, object][])("is %s for %j", (expected, overrides) => {
    expect(parseOne(overrides).merge as string).toBe(expected);
  });

  it("shows requested changes on a PR you opened, where GitHub isn't asked for its verdict", () => {
    const unasked = {
      mergeable: undefined,
      mergeStateStatus: undefined,
      reviewDecision: undefined,
    };
    const { merge } = parseOpened({ ...unasked, ...review("CHANGES_REQUESTED") });
    expect(merge).toBe("changes-requested");
  });
});
