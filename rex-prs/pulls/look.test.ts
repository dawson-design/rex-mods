// Checks which icon a PR gets (look.ts): each rule, and which wins when several apply.

import { describe, expect, it } from "bun:test";
import { lookOf } from "./look.ts";
import { Instant, type Opened, type Pull, type ToReview } from "./pull.ts";

const shared = {
  repo: "acme/api",
  number: 12,
  title: "Add retries",
  url: "https://github.com/acme/api/pull/12",
  author: "sam",
  labels: [],
  updatedAt: Instant.parse("2026-01-02T03:04:05Z"),
  checks: { kind: "passed", count: 3, total: 3 },
  merge: "needs-review",
} as const;
const toReview: ToReview = { ...shared, id: "acme/api#12", reason: "review", tagged: false };
const opened: Opened = {
  ...shared,
  id: "acme/api#12",
  reason: "opened",
  feedback: false,
  reviews: [],
};
const approval = { by: "kim", state: "APPROVED", at: shared.updatedAt };
const failingChecks = { kind: "failing", count: 1, total: 3 } as const;
const pendingChecks = { kind: "pending", count: 2, total: 3 } as const;
const with_ = <T extends Pull>(item: T, more: Partial<T>): T => ({ ...item, ...more });

describe("a PR's icon", () => {
  it("is the bell when its agent needs you, even with failing checks", () => {
    expect(lookOf(with_(toReview, { checks: failingChecks }), "blocked")).toBe("waiting");
  });

  it("is the gear while its agent works", () => {
    expect(lookOf(with_(opened, { merge: "conflicts" }), "working")).toBe("working");
  });

  it("is the storm when its agent failed, it has conflicts, or checks are failing", () => {
    expect(lookOf(toReview, "error")).toBe("failing");
    expect(lookOf(with_(opened, { merge: "conflicts" }), null)).toBe("failing");
    expect(lookOf(with_(toReview, { checks: failingChecks }), "done")).toBe("failing");
  });

  it("is the storm over the pencil when checks fail on a PR with changes requested", () => {
    const item = with_(opened, { merge: "changes-requested", checks: failingChecks });
    expect(lookOf(item, null)).toBe("failing");
  });

  it("is the pencil over the hourglass when changes are requested while checks run", () => {
    const item = with_(opened, { merge: "changes-requested", checks: pendingChecks });
    expect(lookOf(item, null)).toBe("changes");
  });

  it("is the hourglass while checks run, even on an approved PR", () => {
    const item = with_(opened, { checks: pendingChecks, reviews: [approval] });
    expect(lookOf(item, null)).toBe("pending");
  });

  it("is the tick when someone approved your PR", () => {
    expect(lookOf(with_(opened, { reviews: [approval] }), null)).toBe("approved");
  });

  it("is the eye when you're asked to review it, whoever else approved it", () => {
    expect(lookOf(toReview, null)).toBe("review");
    expect(lookOf(with_(toReview, { tagged: true }), "idle")).toBe("review");
  });

  it("is the draft when your PR is a draft, and nothing more pressing applies", () => {
    expect(lookOf(with_(opened, { merge: "draft" }), "done")).toBe("draft");
    expect(lookOf(with_(toReview, { merge: "draft" }), null)).toBe("review");
  });

  it("is the open PR when your PR waits on reviewers", () => {
    expect(lookOf(opened, null)).toBe("open");
  });
});
