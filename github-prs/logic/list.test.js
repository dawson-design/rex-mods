import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { ago, badges, byDependabot, githubBlue, listed } from "./list.js";

const pull = {
  id: "acme/api#12", reason: "review", repo: "acme/api", number: 12, title: "Add retries", author: "sam", labels: ["java"],
  checks: { kind: "passed", count: 3, total: 3 }, merge: "needs-review",
};
const tagged = { ...pull, id: "acme/api#13", title: "Drop the cache", labels: [], tagged: true };
const opened = { ...pull, id: "acme/api#14", reason: "opened", title: "Upgrade Java", labels: [] };
const ids = (view, query = "") => listed([pull, tagged, opened], view, query).map((i) => i.id);
const texts = (item) => badges(item).map((b) => b.text);

describe("the inbox views", () => {
  it("keep review requests, requests by name and your own PRs apart", () => {
    assert.deepEqual(ids("review"), [pull.id, tagged.id]);
    assert.deepEqual(ids("tagged"), [tagged.id]);
    assert.deepEqual(ids("opened"), [opened.id]);
  });
});

describe("searching the inbox", () => {
  for (const query of ["RETRIES", "api#12 add", "sam retries", "java", "  java   add "]) {
    it(`finds a PR by ${JSON.stringify(query)}`, () => assert.deepEqual(ids("review", query), [pull.id]));
  }

  it("needs every word to match", () => assert.deepEqual(ids("review", "retries ops"), []));
  it("stays inside the shown view", () => assert.deepEqual(ids("opened", "java"), [opened.id]));
});

describe("badges", () => {
  it("leave out a PR that is only waiting for a review", () => assert.deepEqual(texts(pull), []));

  it("show what could hold up a PR, merge status first", () => {
    assert.deepEqual(texts({ ...pull, merge: "conflicts", checks: { kind: "failing", count: 2, total: 3 } }), ["Conflicts", "2 failing"]);
    assert.deepEqual(texts({ ...pull, merge: "draft", checks: { kind: "pending", count: 1, total: 3 } }), ["Draft", "1 pending"]);
  });

  it("show when someone approved a PR you opened", () => {
    const reviewed = (...states) => texts({ ...opened, reviews: states.map((state) => ({ by: "kim", state })) });
    assert.deepEqual(reviewed("COMMENTED", "APPROVED"), ["Approved"]);
    assert.deepEqual(reviewed("COMMENTED"), []);
  });

  it("keep a neutral check from reading as passed", () => {
    assert.deepEqual(texts({ ...pull, checks: { kind: "neutral", count: 1, total: 3 } }), ["1 neutral"]);
  });
});

describe("when an item was updated", () => {
  const now = Date.parse("2026-01-10T12:00:00Z");
  const cases = [
    ["2026-01-10T11:59:30Z", "just now"],
    ["2026-01-10T11:59:00Z", "1 minute ago"],
    ["2026-01-10T09:00:00Z", "3 hours ago"],
    ["2026-01-06T11:00:00Z", "4 days ago"],
  ];
  for (const [at, expected] of cases) it(`reads "${expected}"`, () => assert.equal(ago(at, now), expected));
});

describe("the highlighted row", () => {
  it("uses GitHub's light blue on a light theme and its dark one on a dark theme", () => {
    assert.equal(githubBlue("#ffffff").row, "#ddf4ff");
    assert.equal(githubBlue("#17181c").row, "#388bfd1a");
  });
});

describe("the Dependabot label", () => {
  it("goes on Dependabot's PRs and no one else's", () => {
    assert.equal(byDependabot({ ...pull, author: "dependabot" }), true);
    assert.equal(byDependabot(pull), false);
    assert.equal(byDependabot({ ...pull, author: null }), false);
  });
});
