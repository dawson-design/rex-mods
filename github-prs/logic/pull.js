// What the inbox knows about a PR beyond its title: reviews, checks and merge
// status, read from GitHub's GraphQL fields. It does no I/O, so it can be
// tested on its own.

// GitHub takes a tenth of a second or more per PR to answer these.
export const MERGE_FIELDS = "mergeable mergeStateStatus reviewDecision";
export const PULL_FIELDS = `
  isDraft
  reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } } } }
  latestReviews(first: 20) { nodes { state submittedAt author { login } } }
  comments(last: 1) { nodes { author { __typename login } } }
  commits(last: 1) { nodes { commit { statusCheckRollup { contexts(first: 1) {
    checkRunCountsByState { state count } statusContextCountsByState { state count }
  } } } } }`;

const CHECK_KIND = {
  FAILURE: "failing", ERROR: "failing", TIMED_OUT: "failing", STARTUP_FAILURE: "failing", CANCELLED: "failing", ACTION_REQUIRED: "failing",
  IN_PROGRESS: "pending", PENDING: "pending", QUEUED: "pending", WAITING: "pending", EXPECTED: "pending",
  SUCCESS: "passed", SKIPPED: "passed",
};
const MOST_URGENT_FIRST = ["failing", "pending", "neutral", "passed"];

const MERGE_BY_REVIEW = { CHANGES_REQUESTED: "changes-requested", REVIEW_REQUIRED: "needs-review" };
const MERGE_BY_STATE = { CLEAN: "ready", UNSTABLE: "ready", HAS_HOOKS: "ready", BLOCKED: "blocked", BEHIND: "blocked" };

// me: the login gh is signed in with.
export const parsePull = (node, me) => ({
  tagged: tagged(node, me), reviews: reviews(node, me), feedback: feedback(node, me), checks: checks(node), merge: merge(node),
});

// Only a person has a login here, so a request to a team the person is in doesn't count.
const tagged = ({ reviewRequests }, me) => (reviewRequests?.nodes ?? []).some((r) => r.requestedReviewer?.login === me);

// Each other person's latest review. Replying to a comment on your own PR counts as a review on GitHub.
const reviews = ({ latestReviews }, me) =>
  (latestReviews?.nodes ?? []).filter((r) => r.author && r.author.login !== me).map((r) => ({ by: r.author.login, state: r.state, at: r.submittedAt }));

const ASKS_FOR_WORK = new Set(["CHANGES_REQUESTED", "COMMENTED"]);

// Something another person is waiting for an answer to. Bots' comments are mostly
// reports, but their reviews, such as code scanning, count.
function feedback(node, me) {
  const last = node.comments?.nodes?.at(-1)?.author;
  const unanswered = Boolean(last) && last.login !== me && last.__typename !== "Bot";
  return unanswered || reviews(node, me).some((r) => ASKS_FOR_WORK.has(r.state));
}

function checks({ commits }) {
  const contexts = commits?.nodes?.[0]?.commit?.statusCheckRollup?.contexts;
  const byState = [...(contexts?.checkRunCountsByState ?? []), ...(contexts?.statusContextCountsByState ?? [])];
  const counts = { failing: 0, pending: 0, neutral: 0, passed: 0 };
  for (const { state, count } of byState) counts[CHECK_KIND[state] ?? "neutral"] += count;
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const kind = MOST_URGENT_FIRST.find((k) => counts[k] > 0) ?? "none";
  return { kind, count: counts[kind] ?? 0, total };
}

// Without MERGE_FIELDS, only a draft or a reviewer's requested changes can be told.
function merge({ isDraft, mergeable, mergeStateStatus, reviewDecision, latestReviews }) {
  if (isDraft) return "draft";
  if (mergeable === "CONFLICTING") return "conflicts";
  const changesRequested = (latestReviews?.nodes ?? []).some((r) => r.state === "CHANGES_REQUESTED");
  const decision = reviewDecision ?? (changesRequested ? "CHANGES_REQUESTED" : null);
  return MERGE_BY_REVIEW[decision] ?? MERGE_BY_STATE[mergeStateStatus] ?? "unknown";
}
