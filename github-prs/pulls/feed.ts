// Which searches find the PRs, and how what they return becomes one list.

import { z } from "zod";
import { Failure, readJson } from "../../shared/program.ts";
import { MERGE_FIELDS, PULL_FIELDS, PullNode, toPull } from "./node.ts";
import type { Pull } from "./pull.ts";

export const REFRESH_MS = 2 * 60 * 1000;
export const LIMIT = 100;
export type Loaded = Readonly<{ items: readonly Pull[]; truncated: boolean }>;

// In this order: a PR both searches return keeps the first one's reason.
const SEARCHES = [
  {
    reason: "review",
    filter: "is:pr review-requested:@me",
    fields: `${PULL_FIELDS} ${MERGE_FIELDS}`,
  },
  { reason: "opened", filter: "is:pr author:@me", fields: PULL_FIELDS },
] as const;

// GitHub gives up on a request after about ten seconds. Together the two searches take
// about eight, so each gets a request of its own.
export const FEED_QUERIES = SEARCHES.map(
  ({ reason, filter, fields }) => `query { viewer { login }
  ${reason}: search(type: ISSUE, first: ${LIMIT}, query: "is:open ${filter} sort:updated-desc") { nodes {
    ... on PullRequest { ${fields} }
  } }
}`,
);

const Found = z.object({ nodes: z.array(z.unknown()) }).optional();
const Output = z.object({
  data: z.object({ viewer: z.object({ login: z.string() }), review: Found, opened: Found }),
});

// outputs: what gh printed for each of FEED_QUERIES.
export function parseFeed(outputs: readonly string[], host: string): Loaded {
  const lists = SEARCHES.map(({ reason }, at) => {
    const data = readJson(Output, outputs[at] ?? "")?.data;
    const nodes = data?.[reason]?.nodes;
    if (!data || !nodes) throw new Failure("gh printed search results this list can't read.");
    return nodes.map((node) => toPull(parseNode(node, host), reason, data.viewer.login));
  });
  return { items: merged(lists.flat()), truncated: lists.some((list) => list.length >= LIMIT) };
}

// The list opens PRs' links, so only links on the host get in.
function parseNode(node: unknown, host: string) {
  const { data } = PullNode.safeParse(node);
  if (data?.url.startsWith(`https://${host}/`)) return data;
  throw new Failure(`gh returned a PR this list can't read (${nameOf(node)}).`);
}

const Named = z.object({ number: z.number(), repository: z.object({ nameWithOwner: z.string() }) });

function nameOf(node: unknown) {
  const { data } = Named.safeParse(node);
  return data ? `${data.repository.nameWithOwner}#${data.number}` : "unknown";
}

// Newest activity first.
const merged = (items: readonly Pull[]) =>
  items
    .filter((item, at) => items.findIndex(({ id }) => id === item.id) === at)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
