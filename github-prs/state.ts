// What the program knows and what the person has chosen. Solid redraws only what depends on
// the part that changed.

import type { Agent } from "./agent/agents.ts";
import type { Tab } from "./agent/tab.ts";
import type { Feed, Marks, Pull, PullId } from "./pulls/pull.ts";

// Either a question, such as which GitHub account to show, or that account's list.
export type Page =
  | Readonly<{ kind: "question"; text: string; options: readonly string[] }>
  | Readonly<{ kind: "list"; host: string; canSwitch: boolean }>;

export type View = "review" | "tagged" | "opened";

// Above the PRs. handOff: which agent gets a PR. settings: which agents the person uses.
export type Panel =
  | Readonly<{ kind: "handOff"; item: Pull; agents: readonly Agent[] }>
  | Readonly<{ kind: "settings"; agents: readonly Agent[] }>;

export type ListState = Readonly<{
  feed: Feed;
  refreshing: boolean;
  marks: Marks;
  tabs: readonly Tab[];
  view: View;
  query: string;
  current: PullId | null; // the row the pointer or the arrow keys are on
  preparing: PullId | null; // the PR an agent is being set up for
  message: Readonly<{ text: string; bad: boolean }> | null;
  panel: Panel | null;
  offer: "later" | "asking" | "answered"; // whether to ask about adding the list to Rex
}>;
