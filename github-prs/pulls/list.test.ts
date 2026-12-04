import { describe, expect, it } from "bun:test";
import type { View } from "../state.ts";
import { ago, badges, byDependabot, listed, moveSelection } from "./list.ts";
import { Instant, type Opened, type Pull, type ToReview } from "./pull.ts";

const at = Instant.parse("2026-01-02T03:04:05Z");
const shared = {
  repo: "acme/api",
  number: 12,
  url: "https://ghe.example.com/acme/api/pull/12",
  author: "sam",
  labels: [],
  updatedAt: at,
  checks: { kind: "passed", count: 3, total: 3 },
  merge: "needs-review",
} as const;
const pull: ToReview = {
  ...shared,
  id: "acme/api#12",
  reason: "review",
  title: "Add retries",
  labels: ["java"],
  tagged: false,
};
const tagged: ToReview = {
  ...pull,
  id: "acme/api#13",
  title: "Drop the cache",
  labels: [],
  tagged: true,
};
const opened: Opened = {
  ...shared,
  id: "acme/api#14",
  reason: "opened",
  title: "Upgrade Java",
  feedback: false,
  reviews: [],
};
const ids = (view: View, query = "") =>
  listed([pull, tagged, opened], view, query).map((i) => i.id);
const texts = (item: Pull) => badges(item).map((b) => b.text);

describe("the lists", () => {
  it("keep review requests, requests by name and your own PRs apart", () => {
    expect(ids("review")).toEqual([pull.id, tagged.id]);
    expect(ids("tagged")).toEqual([tagged.id]);
    expect(ids("opened")).toEqual([opened.id]);
  });
});

describe("searching the list", () => {
  it.each(["RETRIES", "api#12 add", "sam retries", "java", "  java   add "])(
    "finds a PR by %j",
    (query) => expect(ids("review", query)).toEqual([pull.id]),
  );

  it("needs every word to match", () => expect(ids("review", "retries ops")).toEqual([]));
  it("stays inside the shown list", () => expect(ids("opened", "retries")).toEqual([]));
});

describe("badges", () => {
  it("leave out a PR that is only waiting for a review", () => expect(texts(pull)).toEqual([]));

  it("show what could hold up a PR, merge status first", () => {
    const conflicts = { kind: "failing", count: 2, total: 3 } as const;
    expect(texts({ ...pull, merge: "conflicts", checks: conflicts })).toEqual([
      "Conflicts",
      "2 failing",
    ]);
    const running = { kind: "pending", count: 1, total: 3 } as const;
    expect(texts({ ...pull, merge: "draft", checks: running })).toEqual(["Draft", "1 pending"]);
  });

  it("show when someone approved a PR you opened", () => {
    const reviewed = (...states: string[]) =>
      texts({ ...opened, reviews: states.map((state) => ({ by: "kim", state, at })) });
    expect(reviewed("COMMENTED", "APPROVED")).toEqual(["Approved"]);
    expect(reviewed("COMMENTED")).toEqual([]);
  });

  it("keep a neutral check from reading as passed", () => {
    const checks = { kind: "neutral", count: 1, total: 3 } as const;
    expect(texts({ ...pull, checks })).toEqual(["1 neutral"]);
  });
});

describe("when a PR was updated", () => {
  const now = Date.parse("2026-01-10T12:00:00Z");
  it.each([
    ["just now", "2026-01-10T11:59:30Z"],
    ["1 minute ago", "2026-01-10T11:59:00Z"],
    ["3 hours ago", "2026-01-10T09:00:00Z"],
    ["4 days ago", "2026-01-06T11:00:00Z"],
  ])("reads %j", (expected, updatedAt) => expect(ago(updatedAt, now)).toBe(expected));
});

describe("the Dependabot label", () => {
  it("goes on Dependabot's PRs and no one else's", () => {
    expect(byDependabot({ ...pull, author: "dependabot" })).toBe(true);
    expect(byDependabot(pull)).toBe(false);
    expect(byDependabot({ ...pull, author: null })).toBe(false);
  });
});

describe("the arrow keys", () => {
  const rows = [pull, tagged];

  it("start at the first row when no row is highlighted", () => {
    expect(moveSelection(rows, null, 1)).toBe(pull.id);
    expect(moveSelection(rows, null, -1)).toBe(pull.id);
  });

  it("move from the highlighted row and stop at the ends", () => {
    expect(moveSelection(rows, pull.id, 1)).toBe(tagged.id);
    expect(moveSelection(rows, tagged.id, 1)).toBe(tagged.id);
    expect(moveSelection(rows, pull.id, -1)).toBe(pull.id);
  });
});
