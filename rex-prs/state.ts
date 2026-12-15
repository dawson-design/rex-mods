// What the program knows and what the person has chosen. Solid redraws only what depends on
// the part that changed.

import type { Tab } from "../shared/agents/tabs.ts";
import type { Feed, Marks, Pull, PullId } from "./pulls/pull.ts";

// Either a question, such as which GitHub account to show, or that account's list.
export type Page =
  | Readonly<{ kind: "question"; text: string; options: readonly string[] }>
  | Readonly<{ kind: "list"; host: string; canSwitch: boolean }>;

export type View = "review" | "tagged" | "opened";

// When a message leaves the footer:
//   "refresh": at the end of the next refresh, which says what it found instead. For news from
//     a refresh.
//   "pick": then too, or once the highlighted PR changes, or the agent starts or stops setting
//     one up, any of which can make it untrue. For why the agent didn't start.
//   "seen": once the person next clicks or presses a key, and not before, so a list they weren't
//     watching still shows it. For what came of a click, and what went wrong as the list started.
export type Lifetime = "refresh" | "pick" | "seen";

// What the footer says in place of when the list was last updated. bad: an error, which shows
// in red, with the keys still named beside or below it.
export type Message = Readonly<{ text: string; bad: boolean; lasts: Lifetime }>;

export type ListState = Readonly<{
  feed: Feed;
  refreshing: boolean;
  marks: Marks;
  tabs: readonly Tab[];
  view: View;
  query: string;
  current: PullId | null; // the row the pointer or the arrow keys are on
  preparing: PullId | null; // the PR the agent is being set up for
  signedOut: string | null; // why the last refresh failed, when signing in to GitHub again fixes it
  signingIn: boolean; // whether the tab for signing in to GitHub again is open
  // At most one of each lifetime, the newest last. The footer shows the newest, and an older one
  // shows again once the newer one goes.
  messages: readonly Message[];
  offer: "later" | "asking" | "answered"; // whether to ask about adding the list to Rex
  // A clone of item's repo found outside the settings' folders, while the list asks whether to
  // add folder, the one that holds it, and start the agent. null when it isn't asking.
  found: Readonly<{ item: Pull; folder: string }> | null;
  agent: string; // the name of the agent the settings choose, as of the last refresh
}>;
