// The list's state, and what each click and key does to it.

import { createEffect, createMemo, on, onCleanup } from "solid-js";
import { createStore, reconcile, type SetStoreFunction } from "solid-js/store";
import type { Tab } from "../shared/agents/tabs.ts";
import { explain } from "../shared/program.ts";
import type { Addon } from "../shared/rex/addon.ts";
import type { Launch } from "./agent/launch.ts";
import { agentAction, tabName, whyNot } from "./agent/tab.ts";
import { type Loaded, REFRESH_MS } from "./pulls/feed.ts";
import { SignedOut } from "./pulls/github.ts";
import { listed, moveSelection, selectionAfter, VIEW_ORDER } from "./pulls/list.ts";
import { forgetStale, isNew, type MarksFile, markItems, status } from "./pulls/marks.ts";
import type { Feed, Mark, Pull, PullId } from "./pulls/pull.ts";
import { createNews, type Report } from "./rex/news.ts";
import { withTilde } from "./settings.ts";
import type { Lifetime, ListState, View } from "./state.ts";

// Everything outside the list.
export type Services = Readonly<{
  loadFeed: () => Promise<Loaded>;
  readTabs: () => Promise<readonly Tab[]>;
  watchTabs: (changed: () => void) => () => void;
  openUrl: (url: string) => Promise<unknown>;
  // Returns to the agent's tab for the PR, or with starts, opens one when there's none. Resolves
  // with what came of it: without starts, a tab that has closed opens nothing.
  openAgent: (item: Pull, starts: boolean) => Promise<Launch>;
  // Adds a folder that holds clones to the settings. Throws when they can't be written.
  addCheckout: (folder: string) => void;
  home: string; // the person's home folder, which a folder in it is shown under as ~
  agentName: () => string; // the name of the agent the settings choose now
  openSignIn: () => Promise<unknown>; // ends when the tab for signing in to the list's host closes
  marks: MarksFile;
  report: Report;
  // The list's file in Rex's config, which the list offers to add, and brings up to date when a
  // new version starts. update resolves with what to tell the person about it, as when it saved
  // the old file, which had changes the list didn't make, or null. null when the list can't be
  // added to Rex.
  addon: (Addon & Readonly<{ update: () => Promise<string | null> }>) | null;
  // Writes the list's skill where agents look for it, or null when this isn't the installed
  // program. Throws when it can't be written.
  installSkill: (() => void) | null;
}>;

// Only this file changes the state.
type SetState = SetStoreFunction<{ -readonly [Key in keyof ListState]: ListState[Key] }>;

type Context = Services &
  Readonly<{
    state: ListState;
    set: SetState;
    visible: () => readonly Pull[];
    news: ReturnType<typeof createNews>;
    say: (text: string, bad: boolean, lasts: Lifetime) => void;
    clear: (...ending: Lifetime[]) => void; // ends the messages with these lifetimes
    updateTabs: () => Promise<void>;
    updateAddon: () => Promise<void>;
    writeSkill: () => void;
  }>;

export type List = ReturnType<typeof createList>;

// Call it inside a Solid component, which stops it when the component goes away.
export function createList(services: Services) {
  const [state, set]: [ListState, SetState] = createStore<ListState>({
    feed: { kind: "loading" },
    refreshing: false,
    marks: services.marks.load(),
    tabs: [],
    view: "review",
    query: "",
    current: null,
    preparing: null,
    signedOut: null,
    signingIn: false,
    messages: [],
    offer: "later",
    found: null,
    agent: services.agentName(),
  });
  const say: Context["say"] = (text, bad, lasts) =>
    set("messages", (messages) => [
      ...messages.filter((m) => m.lasts !== lasts),
      { text, bad, lasts },
    ]);
  const clear: Context["clear"] = (...ending) =>
    set("messages", (messages) => messages.filter(({ lasts }) => !ending.includes(lasts)));
  const context: Context = {
    ...services,
    state,
    set,
    visible: createMemo(() => listed(unacked(state), state.view, state.query)),
    news: createNews(services.report),
    say,
    clear,
    updateTabs: tabUpdater(services, set),
    updateAddon: addonUpdater(services, say),
    writeSkill: skillWriter(services, say),
  };
  const refresh = refresher(context);
  const timer = setInterval(refresh, REFRESH_MS);
  onCleanup(() => clearInterval(timer));
  onCleanup(services.watchTabs(context.updateTabs));
  createEffect(
    on([() => state.current, () => state.preparing], () => clear("pick"), { defer: true }),
  );
  const { highlight, ...chosen } = choosing(context);
  const opened = opening(context);
  return {
    state,
    visible: context.visible,
    highlight, // pointing at a row isn't doing something, so it leaves messages to be seen
    ...seenBy(() => clear("seen"), {
      refresh,
      ...marking(context),
      ...chosen,
      ...opened,
      ...offering(context),
      ...answering(context, opened.agent),
      ...signing(context, refresh),
    }),
  };
}

type Handlers = Readonly<Record<string, (...args: never[]) => unknown>>;

// Each thing the person does first ends the messages that wait for them to see them, since
// they're looking.
function seenBy<T extends Handlers>(seen: () => void, handlers: T): T {
  const acts = Object.entries(handlers).map(([name, act]) => [
    name,
    (...args: never[]) => {
      seen();
      return act(...args);
    },
  ]);
  return Object.fromEntries(acts) as T;
}

// The message the footer shows, or null when it shows when the list was last updated.
export const footerMessage = ({ messages }: ListState) => messages.at(-1) ?? null;

const items = (feed: Feed) => (feed.kind === "ready" ? feed.items : []);
export const unacked = ({ feed, marks }: ListState) =>
  items(feed).filter((item) => status(item, marks) !== "done");

// Trying again can't help until gh is signed in.
export const offersSignIn = ({ signedOut, signingIn }: ListState) =>
  signedOut !== null && !signingIn;

// With no PRs to show, the offer to sign in again takes the list's place, and enter accepts it.
// Above PRs, enter still opens the highlighted one, so l accepts it.
export const inPlaceOfList = ({ feed }: ListState) => feed.kind === "failed";

// One look at a time, so an older answer can't replace a newer one. A look asked for during one
// runs once it ends, and every ask resolves only when the looks end, so its caller sees the tabs
// as they were after it asked. When Rex doesn't list them, the tabs stay as they were.
function tabUpdater({ readTabs }: Services, set: SetState) {
  let looking: Promise<void> | null = null;
  let again = false;
  async function look() {
    try {
      while (again) {
        again = false;
        const tabs = await readTabs().catch(() => null);
        if (tabs) set({ tabs });
      }
    } finally {
      looking = null;
    }
  }
  return () => {
    again = true;
    looking ??= look();
    return looking;
  };
}

// Agents need the skill to set the list up, and an upgrade can change it, so the installed
// program writes it once a list, after its first load, so what it says isn't hidden by what the
// load says. The list works without it, so a failure is only said.
function skillWriter({ installSkill }: Services, say: Context["say"]) {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    try {
      installSkill?.();
    } catch (e) {
      const why = explain(e);
      say(
        `The rex-prs skill couldn't be written, so agents may use an older one. ${why}`,
        true,
        "seen",
      );
    }
  };
}

// Once a list, after its first load. Its message lasts until seen, since the list may have
// started in a tab nobody was looking at.
function addonUpdater({ addon }: Services, say: Context["say"]) {
  let done = false;
  return async () => {
    if (!addon || done) return;
    done = true;
    try {
      const said = await addon.update();
      if (said) say(said, false, "seen");
    } catch (e) {
      say(`rex-prs.lua in Rex's config wasn't updated. ${explain(e)}`, true, "seen");
    }
  };
}

function refresher(context: Context) {
  const { state, set, marks: file, news, say, clear } = context;
  const { updateTabs, updateAddon, writeSkill, loadFeed, addon } = context;
  let closed = false; // a refresh can finish after the list is gone
  onCleanup(() => {
    closed = true;
  });

  function loaded({ items, truncated }: Loaded) {
    const firstRun = !file.exists(); // when everything already there counts as seen
    const marks = file.update((saved) =>
      firstRun ? markItems(saved, items, "seen") : forgetStale(saved, items),
    );
    const feed: Feed = { kind: "ready", items, truncated, fetchedAt: new Date() };
    set("feed", reconcile(feed, { key: "id" })); // keeps the rows of PRs that are still there
    set({ marks, signedOut: null });
    clear("refresh", "pick");
    news.loaded(items, marks);
  }

  // A failed refresh leaves the last good feed on screen. When signing in again fixes it, the
  // offer to sign in says why, so no message does.
  function failed(e: unknown) {
    const error = explain(e);
    const signedOut = e instanceof SignedOut ? error : null;
    set({ signedOut });
    clear("refresh", "pick");
    if (state.feed.kind !== "ready") return set({ feed: { kind: "failed", error } });
    if (!signedOut) say(`Refresh failed: ${error}`, true, "refresh");
  }

  // Asks Rex whether the list is added, so it offers to be when it isn't. When it can't tell, as
  // when init.lua can't be read, it says why and doesn't ask. Resolves with whether it could.
  async function offerUnlessAdded(isAdded: () => Promise<boolean>) {
    try {
      set({ offer: (await isAdded()) ? "answered" : "asking" });
      return true;
    } catch (e) {
      set({ offer: "answered" });
      say(`This list couldn't check whether it's added to Rex. ${explain(e)}`, true, "seen");
      return false;
    }
  }

  // One run at a time, so an older answer can't replace a newer one. A refresh asked for during
  // a run, whether it's loading, reading the tabs or asking Rex about the list, runs once that
  // ends, as after signing in, when the load under way may have asked gh before it had the new
  // sign-in. Rex is asked only after the newest load, which decides whether to offer. When the
  // list can't tell whether it's added, rex-prs.lua isn't brought up to date either, as that
  // reads the same config and would only say the same again.
  let again = false;
  let cantTell = false;
  return async () => {
    again = true;
    if (state.refreshing) return;
    set({ refreshing: true });
    while (again) {
      again = false;
      try {
        const feed = await loadFeed();
        if (closed) return;
        loaded(feed);
      } catch (e) {
        if (closed) return;
        failed(e);
      }
      await updateTabs();
      if (again) continue;
      const canOffer = addon && state.offer === "later" && state.feed.kind === "ready";
      if (canOffer && !(await offerUnlessAdded(() => addon.isAdded()))) cantTell = true;
      if (!cantTell) await updateAddon();
      writeSkill();
    }
    set({ refreshing: false, agent: context.agentName() });
  };
}

function marking({ state, set, marks: file, news, visible }: Context) {
  function mark(marked: readonly Pull[], value: Mark["state"]) {
    const marks = file.update((saved) => markItems(saved, marked, value));
    set({ marks });
    news.marked(items(state.feed), marks);
  }

  // Marking the highlighted PR moves on to the next one, for working down the list.
  function markAndMove(item: Pull, value: Mark["state"]) {
    if (item.id === state.current) set({ current: selectionAfter(visible(), item.id) });
    mark([item], value);
  }

  return {
    pick(item: Pull) {
      set({ current: item.id });
      if (isNew(item, state.marks)) mark([item], "seen");
    },
    see: (item: Pull) => markAndMove(item, "seen"),
    ack: (item: Pull) => markAndMove(item, "done"),
    seeAll() {
      const fresh = visible().filter((item) => isNew(item, state.marks));
      mark(fresh, "seen");
    },
  };
}

function choosing({ state, set, visible }: Context) {
  const show = (view: View) => set({ view, current: null });
  return {
    show,
    showNext(delta: number) {
      const at = VIEW_ORDER.indexOf(state.view) + delta;
      show(VIEW_ORDER[Math.max(0, Math.min(at, VIEW_ORDER.length - 1))] ?? state.view);
    },
    search: (query: string) => set({ query, current: null }),
    highlight: (id: PullId) => set({ current: id }),
    move: (delta: number) => set({ current: moveSelection(visible(), state.current, delta) }),
  };
}

function opening({ state, set, say, updateTabs, openUrl, openAgent }: Context) {
  // Only one PR is set up at a time, but an open tab can always be returned to. A tab that has
  // closed since the list looked is started again only once the list has looked again and
  // checked the PR, as for any start.
  async function agent(item: Pull): Promise<void> {
    const action = agentAction(item, state.tabs, state.preparing);
    const refused = whyNot(action, state.agent);
    if (refused) return say(refused, false, "pick");
    const starts = action === "start";
    if (starts) set({ preparing: item.id });
    let launch: Launch | null = null;
    try {
      launch = await openAgent(item, starts);
    } catch (e) {
      const could = starts ? "Could not start" : "Could not go back to";
      say(`${could} "${tabName(item)}": ${explain(e)}`, true, "seen");
    }
    if (starts) set({ preparing: null });
    if (launch?.kind === "found") set({ found: { item, folder: launch.clone.folder } });
    await updateTabs();
    if (launch?.kind !== "closed") return;
    if (agentAction(item, state.tabs, state.preparing) === "start") return agent(item);
    say(`Could not go back to "${tabName(item)}": Its tab has closed.`, true, "seen");
  }

  return {
    async open(item: Pull) {
      try {
        await openUrl(item.url);
      } catch (e) {
        say(explain(e), true, "seen");
      }
    },
    agent,
  };
}

function offering({ set, say, addon }: Context) {
  const notNow = () => set({ offer: "answered" });
  return {
    notNow,
    async addToRex() {
      notNow();
      try {
        await addon?.add();
        say(`Added. It's in the command palette as "GitHub PRs".`, false, "seen");
      } catch (e) {
        say(`This list wasn't added. ${explain(e)}`, true, "seen");
      }
    },
  };
}

// Whether to add the folder that holds a clone found outside the settings' folders. Adding it
// starts the agent, which then finds the clone there. Not now starts nothing.
function answering(
  { state, set, say, addCheckout, home }: Context,
  agent: (item: Pull) => Promise<void>,
) {
  return {
    async addFolder() {
      const { found } = state;
      if (!found) return;
      set({ found: null });
      try {
        addCheckout(found.folder);
      } catch (e) {
        return say(
          `${withTilde(found.folder, home)} wasn't added to your clone folders. ${explain(e)}`,
          true,
          "seen",
        );
      }
      await agent(found.item);
    },
    skipFolder: () => set({ found: null }),
  };
}

// Once the tab closes, a refresh shows the PRs, or offers to sign in again.
function signing({ state, set, say, openSignIn }: Context, refresh: () => Promise<void>) {
  return {
    async signIn() {
      if (!offersSignIn(state)) return;
      set({ signingIn: true });
      try {
        await openSignIn();
      } catch (e) {
        say(explain(e), true, "seen");
      }
      set({ signingIn: false });
      await refresh();
    },
  };
}
