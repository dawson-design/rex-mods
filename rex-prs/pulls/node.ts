// A PR as GitHub's GraphQL API describes it, and what the list makes of it.

import { z } from "zod";
import { type Checks, Instant, type Merge, type Pull, type Review } from "./pull.ts";

export const PULL_FIELDS = `
  number title url updatedAt isDraft repository { nameWithOwner } author { login }
  labels(first: 10) { nodes { name } }
  reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
  latestReviews(first: 20) { nodes { state submittedAt author { login } } }
  comments(last: 1) { nodes { author { __typename login } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 1) {
    checkRunCountsByState { state count } statusContextCountsByState { state count }
  } } } } }`;
// GitHub takes a tenth of a second or more per PR to answer these.
export const MERGE_FIELDS = "mergeable mergeStateStatus reviewDecision";

const nodes = <T extends z.ZodType>(node: T) =>
  z
    .object({ nodes: z.array(node).nullish() })
    .nullish()
    .transform((connection) => connection?.nodes ?? []);

const Author = z.object({ login: z.string() }).nullish();
const Commenter = z.object({ __typename: z.string(), login: z.string() }).nullish();
// Only a person has a login here, so a request to a team the person is in doesn't count.
const Reviewer = z.object({ login: z.string().nullish() }).nullish();
const Counts = z.array(z.object({ state: z.string(), count: z.number() })).nullish();
const Contexts = z.object({ checkRunCountsByState: Counts, statusContextCountsByState: Counts });
const Rollup = z.object({ contexts: Contexts.nullish() }).nullish();

export const PullNode = z.object({
  number: z.int().positive(),
  title: z.string(),
  url: z.string(),
  updatedAt: Instant,
  isDraft: z.boolean().nullish(),
  repository: z.object({ nameWithOwner: z.templateLiteral([z.string(), "/", z.string()]) }),
  author: Author,
  labels: nodes(z.object({ name: z.string() })),
  reviewRequests: nodes(z.object({ requestedReviewer: Reviewer })),
  latestReviews: nodes(
    z.object({ state: z.string(), submittedAt: Instant.nullish(), author: Author }),
  ),
  comments: nodes(z.object({ author: Commenter })),
  commits: nodes(z.object({ commit: z.object({ statusCheckRollup: Rollup }) })),
  mergeable: z.string().nullish(),
  mergeStateStatus: z.string().nullish(),
  reviewDecision: z.string().nullish(),
});
type PullNode = z.infer<typeof PullNode>;

// me: the login gh is signed in with.
export function toPull(node: PullNode, reason: Pull["reason"], me: string): Pull {
  const repo = node.repository.nameWithOwner;
  const shared = {
    id: `${repo}#${node.number}` as const,
    repo,
    number: node.number,
    title: node.title,
    url: node.url,
    author: node.author?.login ?? null,
    labels: node.labels.map((label) => label.name),
    updatedAt: node.updatedAt,
    checks: checks(node),
    merge: merge(node),
  };
  if (reason === "review") return { ...shared, reason, tagged: isTagged(node, me) };
  const reviews = othersReviews(node, me);
  return { ...shared, reason, reviews, feedback: hasFeedback(node, reviews, me) };
}

const isTagged = ({ reviewRequests }: PullNode, me: string) =>
  reviewRequests.some(({ requestedReviewer }) => requestedReviewer?.login === me);

// Each other person's latest review. Replying to a comment on your own PR counts as a review on GitHub.
const othersReviews = ({ latestReviews }: PullNode, me: string): Review[] =>
  latestReviews.flatMap(({ author, state, submittedAt: at }) =>
    author && at && author.login !== me ? [{ by: author.login, state, at }] : [],
  );

const ASKS_FOR_WORK = new Set(["CHANGES_REQUESTED", "COMMENTED"]);

// Something another person is waiting for an answer to. Bots' comments are mostly
// reports, but their reviews, such as code scanning, count.
function hasFeedback({ comments }: PullNode, reviews: readonly Review[], me: string) {
  const last = comments.at(-1)?.author;
  const unanswered = last != null && last.login !== me && last.__typename !== "Bot";
  return unanswered || reviews.some(({ state }) => ASKS_FOR_WORK.has(state));
}

type CheckKind = Exclude<Checks["kind"], "none">;
const MOST_URGENT_FIRST: readonly CheckKind[] = ["failing", "pending", "neutral", "passed"];
const CHECK_STATES: Readonly<Record<CheckKind, readonly string[]>> = {
  failing: ["FAILURE", "ERROR", "TIMED_OUT", "STARTUP_FAILURE", "CANCELLED", "ACTION_REQUIRED"],
  pending: ["IN_PROGRESS", "PENDING", "QUEUED", "WAITING", "EXPECTED"],
  neutral: [], // and any state GitHub adds later
  passed: ["SUCCESS", "SKIPPED"],
};
const checkKind = (state: string) =>
  MOST_URGENT_FIRST.find((kind) => CHECK_STATES[kind].includes(state)) ?? "neutral";

function checks({ commits }: PullNode): Checks {
  const contexts = commits[0]?.commit.statusCheckRollup?.contexts;
  const states = [
    ...(contexts?.checkRunCountsByState ?? []),
    ...(contexts?.statusContextCountsByState ?? []),
  ];
  const sum = (counted: typeof states) => counted.reduce((total, { count }) => total + count, 0);
  const countOf = (kind: CheckKind) => sum(states.filter(({ state }) => checkKind(state) === kind));
  const kind = MOST_URGENT_FIRST.find((each) => countOf(each) > 0);
  return kind
    ? { kind, count: countOf(kind), total: sum(states) }
    : { kind: "none", count: 0, total: 0 };
}

const MERGE_BY_REVIEW: Readonly<Record<string, Merge>> = {
  CHANGES_REQUESTED: "changes-requested",
  REVIEW_REQUIRED: "needs-review",
};
const MERGE_BY_STATE: Readonly<Record<string, Merge>> = {
  CLEAN: "ready",
  UNSTABLE: "ready",
  HAS_HOOKS: "ready",
  BLOCKED: "blocked",
  BEHIND: "blocked",
};

// Without MERGE_FIELDS, only a draft or a reviewer's requested changes can be told.
function merge(node: PullNode): Merge {
  if (node.isDraft) return "draft";
  if (node.mergeable === "CONFLICTING") return "conflicts";
  const changesRequested = node.latestReviews.some(({ state }) => state === "CHANGES_REQUESTED");
  const decision = node.reviewDecision ?? (changesRequested ? "CHANGES_REQUESTED" : "");
  return MERGE_BY_REVIEW[decision] ?? MERGE_BY_STATE[node.mergeStateStatus ?? ""] ?? "unknown";
}
