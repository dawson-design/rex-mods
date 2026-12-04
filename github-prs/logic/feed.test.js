import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { FeedError, announcements, arrivals, isNew, parseFeed, parseStoredMarks, moveSelection } from "./feed.js";

const HOST = "ghe.example.com";
const checkStates = (counts) => Object.entries(counts).map(([state, count]) => ({ state, count }));

const rollup = (checkRuns, statuses = {}) => ({
  nodes: [{ commit: { statusCheckRollup: { contexts: { checkRunCountsByState: checkStates(checkRuns), statusContextCountsByState: checkStates(statuses) } } } }],
});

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
// What gh prints for the two requests a refresh makes.
const response = ({ review = [], opened = [] }) => [
  { viewer: { login: ME }, review: { nodes: review } },
  { viewer: { login: ME }, opened: { nodes: opened } },
].map((data) => JSON.stringify({ data }));

const parse = (lists) => parseFeed(response(lists), HOST).items;
const parseOne = (overrides) => parse({ review: [pr(overrides)] })[0];

describe("the inbox list", () => {
  it("shows review requests and the PRs you opened, newest first", () => {
    const items = parse({ review: [pr({ updatedAt: "2026-01-01T00:00:00Z" })], opened: [pr({ number: 1, updatedAt: "2026-01-03T00:00:00Z" })] });
    assert.deepEqual(items.map((i) => [i.reason, i.number]), [["opened", 1], ["review", 12]]);
  });

  it("lists a PR once when you opened it and it also asks for your team's review", () => {
    assert.deepEqual(parse({ review: [pr()], opened: [pr()] }).map((i) => i.reason), ["review"]);
  });

  it("says when a search returned as many items as it can", () => {
    const full = Array.from({ length: 100 }, (_, i) => pr({ number: i + 1 }));
    assert.equal(parseFeed(response({ review: full }), HOST).truncated, true);
    assert.equal(parseFeed(response({ review: full.slice(1) }), HOST).truncated, false);
  });

  it("refuses a link that leads off the GitHub host", () => {
    assert.throws(() => parseOne({ url: "https://evil.example/acme/api/pull/12" }), FeedError);
  });

  it("reports a response it cannot read instead of showing an empty list", () => {
    const [main] = response({});
    assert.throws(() => parseFeed([main, "<html>"], HOST), FeedError);
    assert.throws(() => parseFeed([main, JSON.stringify({ data: null })], HOST), FeedError);
  });
});

describe("marks saved before the switch to GraphQL", () => {
  const { marks } = parseStoredMarks(JSON.stringify({ "acme/api#12": { at: "2026-01-02T03:04:05Z", state: "seen" } }), null);

  it("still hide the New dot on an unchanged item", () => {
    assert.equal(isNew(parseOne(), marks), false);
  });

  it("show the item as new again after later activity", () => {
    assert.equal(isNew(parseOne({ updatedAt: "2026-01-02T03:04:06Z" }), marks), true);
  });
});

describe("who and what a PR is about", () => {
  it("shows the author and labels", () => {
    const item = parseOne({ labels: { nodes: [{ name: "java" }, { name: "ops" }] } });
    assert.deepEqual([item.author, item.labels], ["sam", ["java", "ops"]]);
  });

  it("shows a PR whose author's account is gone", () => {
    assert.equal(parseOne({ author: null }).author, null);
  });

  it("tells a review you are tagged in from one that only asks your team", () => {
    const requests = (...reviewers) => ({ reviewRequests: { nodes: reviewers.map((requestedReviewer) => ({ requestedReviewer })) } });
    assert.equal(parseOne(requests({}, { login: ME })).tagged, true);
    assert.equal(parseOne(requests({}, { login: "kim" })).tagged, false);
  });
});

describe("feedback on a PR you opened", () => {
  const feedback = (overrides) => parse({ opened: [pr(overrides)] })[0].feedback;
  const review = (state, login = "kim") => ({ latestReviews: { nodes: [{ state, submittedAt: "2026-01-02T03:04:05Z", author: { login } }] } });
  const comment = (login, __typename = "User") => ({ comments: { nodes: [{ author: { __typename, login } }] } });

  it("is a review that requests changes or comments", () => {
    assert.equal(feedback(review("CHANGES_REQUESTED")), true);
    assert.equal(feedback(review("COMMENTED")), true);
    assert.equal(feedback(review("APPROVED")), false);
    assert.equal(feedback(review("DISMISSED")), false);
    assert.equal(feedback(review("COMMENTED", ME)), false);
  });

  it("is a person's comment you haven't answered", () => {
    assert.equal(feedback(comment("kim")), true);
    assert.equal(feedback(comment(ME)), false);
    assert.equal(feedback(comment("coverage", "Bot")), false);
    assert.equal(feedback({}), false);
  });
});

describe("announcements", () => {
  const titles = (before, after) => {
    const shown = new Set(announcements(parse(before)).map((a) => a.key));
    return arrivals(shown, parse(after), {}).map(({ title }) => title);
  };
  const LATER = "2026-01-02T04:00:00Z";
  const reviewed = (state, login) => ({ opened: [pr({ updatedAt: LATER, latestReviews: { nodes: [{ state, submittedAt: LATER, author: { login } }] } })] });

  it("announce a new review request", () => {
    assert.deepEqual(titles({}, { review: [pr()] }), ["Review · api#12"]);
  });

  it("announce reviews of a PR you opened", () => {
    assert.deepEqual(titles({ opened: [pr()] }, reviewed("APPROVED", "kim")), ["kim approved api#12"]);
    assert.deepEqual(titles({ opened: [pr()] }, reviewed("CHANGES_REQUESTED", "kim")), ["kim requested changes on api#12"]);
    assert.deepEqual(titles({ opened: [pr()] }, reviewed("COMMENTED", "kim")), ["kim reviewed api#12"]);
  });

  it("announce each review once", () => {
    assert.deepEqual(titles(reviewed("APPROVED", "kim"), reviewed("APPROVED", "kim")), []);
  });

  it("stay quiet about your own pushes, comments and review replies on a PR you opened", () => {
    assert.deepEqual(titles({ opened: [pr()] }, { opened: [pr({ updatedAt: LATER })] }), []);
    assert.deepEqual(titles({ opened: [pr()] }, reviewed("COMMENTED", ME)), []);
  });
});

describe("checks on a PR", () => {
  const cases = [
    ["count skipped checks as passed", { SUCCESS: 21, SKIPPED: 2 }, { kind: "passed", count: 23, total: 23 }],
    ["put failures first", { FAILURE: 2, IN_PROGRESS: 1, SUCCESS: 20 }, { kind: "failing", count: 2, total: 23 }],
    ["show running checks before passed ones", { QUEUED: 1, SUCCESS: 3 }, { kind: "pending", count: 1, total: 4 }],
    ["show a neutral check as neutral", { NEUTRAL: 1 }, { kind: "neutral", count: 1, total: 1 }],
    ["never count a state GitHub adds later as passed", { SOMETHING_NEW: 1, SUCCESS: 3 }, { kind: "neutral", count: 1, total: 4 }],
  ];
  for (const [name, counts, expected] of cases) {
    it(name, () => assert.deepEqual(parseOne({ commits: rollup(counts) }).checks, expected));
  }

  it("include commit statuses as well as check runs", () => {
    assert.deepEqual(parseOne({ commits: rollup({ SUCCESS: 1 }, { ERROR: 1 }) }).checks, { kind: "failing", count: 1, total: 2 });
  });

  it("show none when the PR has no checks", () => {
    const commits = { nodes: [{ commit: { statusCheckRollup: null } }] };
    assert.deepEqual(parseOne({ commits }).checks, { kind: "none", count: 0, total: 0 });
  });
});

describe("merge status of a PR", () => {
  const cases = [
    ["ready", {}],
    ["draft", { isDraft: true, mergeable: "CONFLICTING" }],
    ["conflicts", { mergeable: "CONFLICTING", reviewDecision: "REVIEW_REQUIRED" }],
    ["changes-requested", { mergeStateStatus: "BLOCKED", reviewDecision: "CHANGES_REQUESTED" }],
    ["needs-review", { mergeStateStatus: "BLOCKED", reviewDecision: "REVIEW_REQUIRED" }],
    ["blocked", { mergeStateStatus: "BLOCKED" }],
    ["blocked", { mergeStateStatus: "BEHIND" }],
    ["unknown", { mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" }],
  ];
  for (const [expected, overrides] of cases) {
    it(`is ${expected} for ${JSON.stringify(overrides)}`, () => assert.equal(parseOne(overrides).merge, expected));
  }

  it("shows requested changes on a PR you opened, where GitHub isn't asked for its verdict", () => {
    const latestReviews = { nodes: [{ state: "CHANGES_REQUESTED", submittedAt: "2026-01-02T03:04:05Z", author: { login: "kim" } }] };
    const unasked = { mergeable: undefined, mergeStateStatus: undefined, reviewDecision: undefined };
    assert.equal(parse({ opened: [pr({ ...unasked, latestReviews })] })[0].merge, "changes-requested");
  });
});

describe("the arrow keys", () => {
  const list = [{ id: "a" }, { id: "b" }];

  it("start at the first row when no row is highlighted", () => {
    assert.equal(moveSelection(list, null, 1), "a");
    assert.equal(moveSelection(list, null, -1), "a");
  });

  it("move from the highlighted row and stop at the ends", () => {
    assert.equal(moveSelection(list, "a", 1), "b");
    assert.equal(moveSelection(list, "b", 1), "b");
    assert.equal(moveSelection(list, "a", -1), "a");
  });
});
