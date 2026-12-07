// The PRs the list shows, and what the person has done with each.

import { z } from "zod";

// An instant as GitHub writes it, such as 2026-12-04T15:00:00Z. They're all in that one
// format, so they sort as text.
export type Instant = string & { readonly __brand: "Instant" };
const UTC_TIMESTAMP = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/;
export const Instant = z.custom<Instant>(
  (value) => typeof value === "string" && UTC_TIMESTAMP.test(value),
);

export type PullId = `${string}/${string}#${number}`;

type Shared = Readonly<{
  id: PullId;
  repo: string;
  number: number;
  title: string;
  url: string;
  author: string | null;
  labels: readonly string[];
  updatedAt: Instant;
  checks: Checks;
  merge: Merge;
}>;

// Someone asked the person, or a team they're in, to review it. tagged: they asked by name.
export type ToReview = Shared & Readonly<{ reason: "review"; tagged: boolean }>;
// The person opened it. feedback: someone is waiting for an answer.
export type Opened = Shared &
  Readonly<{ reason: "opened"; feedback: boolean; reviews: readonly Review[] }>;
export type Pull = ToReview | Opened;

export type Review = Readonly<{ by: string; state: string; at: Instant }>;
export type Checks = Readonly<{
  kind: "failing" | "pending" | "neutral" | "passed" | "none";
  count: number;
  total: number;
}>;
export type Merge =
  | "draft"
  | "conflicts"
  | "changes-requested"
  | "needs-review"
  | "ready"
  | "blocked"
  | "unknown";

// A mark lasts until the PR has new activity. A PR with no mark for its latest activity is new.
export type Mark = Readonly<{ at: Instant; state: "seen" | "done" }>;
export type Marks = Readonly<Record<string, Mark>>;

export type Feed =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "failed"; error: string }>
  | Readonly<{ kind: "ready"; items: readonly Pull[]; truncated: boolean; fetchedAt: Date }>;

export const shortRepo = (repo: string) => repo.slice(repo.lastIndexOf("/") + 1);
