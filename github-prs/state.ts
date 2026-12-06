// What the program knows and what the person has chosen. Solid redraws only what depends on
// the part that changed.

import type { Tab } from "../shared/claude/tabs.ts";
import type { Feed, Marks, PullId } from "./pulls/pull.ts";

// Either a question, such as which GitHub account to show, or that account's list.
export type Page =
  | Readonly<{ kind: "question"; text: string; options: readonly string[] }>
  | Readonly<{ kind: "list"; host: string; canSwitch: boolean }>;

export type View = "review" | "tagged" | "opened";

export type ListState = Readonly<{
  feed: Feed;
  refreshing: boolean;
  marks: Marks;
  tabs: readonly Tab[];
  view: View;
  query: string;
  current: PullId | null; // the row the pointer or the arrow keys are on
  preparing: PullId | null; // the PR Claude is being set up for
  signedOut: string | null; // why the last refresh failed, when signing in to GitHub again fixes it
  signingIn: boolean; // whether the tab for signing in to GitHub again is open
  message: Readonly<{ text: string; bad: boolean }> | null;
  offer: "later" | "asking" | "answered"; // whether to ask about adding the list to Rex
}>;
