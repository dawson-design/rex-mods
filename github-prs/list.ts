// The list's state, and what each click and key does to it.

import { createMemo, onCleanup } from "solid-js";
import { createStore, reconcile, type SetStoreFunction } from "solid-js/store";
import type { Agent, Agents } from "./agent/agents.ts";
import { canStart, findTab, type Tab, tabName } from "./agent/tab.ts";
import { explain } from "./program.ts";
import { type Loaded, REFRESH_MS } from "./pulls/feed.ts";
import { listed, moveSelection, selectionAfter, VIEW_ORDER } from "./pulls/list.ts";
import { forgetStale, isNew, type MarksFile, markItems, status } from "./pulls/marks.ts";
import type { Feed, Mark, Pull, PullId } from "./pulls/pull.ts";
import type { Addon } from "./rex/addon.ts";
import { createNews, type Report } from "./rex/news.ts";
import type { ListState, View } from "./state.ts";

// Everything outside the list.
export type Services = Readonly<{
  loadFeed: () => Promise<Loaded>;
  readTabs: () => Promise<readonly Tab[]>;
  watchTabs: (changed: () => void) => () => void;
  openUrl: (url: string) => Promise<unknown>;
  openAgent: (item: Pull, agent?: Agent) => Promise<unknown>;
  agents: Agents;
  marks: MarksFile;
  report: Report;
  addon: Addon | null; // null when the list can't be added to Rex
}>;

// Only this file changes the state.
type SetState = SetStoreFunction<{ -readonly [Key in keyof ListState]: ListState[Key] }>;

type Context = Services &
  Readonly<{
    state: ListState;
    set: SetState;
    visible: () => readonly Pull[];
    news: ReturnType<typeof createNews>;
    say: (text: string, bad?: boolean) => void;
    updateTabs: () => Promise<void>;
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
    message: null,
    panel: null,
    offer: "later",
  });
  const context: Context = {
    ...services,
    state,
    set,
    visible: createMemo(() => listed(unacked(state), state.view, state.query)),
    news: createNews(services.report),
    say: (text, bad = false) => set({ message: { text, bad } }),
    updateTabs: tabUpdater(services, set),
  };
  const refresh = refresher(context);
  const timer = setInterval(refresh, REFRESH_MS);
  onCleanup(() => clearInterval(timer));
  onCleanup(services.watchTabs(context.updateTabs));
  return {
    state,
    visible: context.visible,
    refresh,
    ...marking(context),
    ...choosing(context),
    ...opening(context),
    ...handingOff(context),
    ...offering(context),
  };
}

const items = (feed: Feed) => (feed.kind === "ready" ? feed.items : []);
export const unacked = ({ feed, marks }: ListState) =>
  items(feed).filter((item) => status(item, marks) !== "done");

// One look at a time, so an older answer can't replace a newer one.
function tabUpdater({ readTabs }: Services, set: SetState) {
  let [looking, again] = [false, false];
  return async () => {
    again = true;
    if (looking) return;
    looking = true;
    while (again) {
      again = false;
      set({ tabs: await readTabs() });
    }
    looking = false;
  };
}

function refresher({ state, set, marks: file, news, say, updateTabs, loadFeed, addon }: Context) {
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
    set({ marks, message: null });
    news.loaded(items, marks);
  }

  // A failed refresh leaves the last good feed on screen.
  function failed(error: string) {
    if (state.feed.kind === "ready") say(`Refresh failed: ${error}`, true);
    else set({ feed: { kind: "failed", error } });
  }

  return async () => {
    if (state.refreshing) return;
    set({ refreshing: true });
    try {
      const feed = await loadFeed();
      if (closed) return;
      loaded(feed);
    } catch (e) {
      failed(explain(e));
    }
    await updateTabs();
    set({ refreshing: false });
    const canOffer = addon && state.offer === "later" && state.feed.kind === "ready";
    if (canOffer) set({ offer: (await addon.isAdded()) ? "answered" : "asking" });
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

function opening({ say, openUrl }: Context) {
  return {
    async open(item: Pull) {
      try {
        await openUrl(item.url);
      } catch (e) {
        say(explain(e), true);
      }
    },
  };
}

function handingOff({ state, set, say, updateTabs, openAgent, agents }: Context) {
  // Only one PR is set up at a time, but an open tab can always be returned to.
  async function handOff(item: Pull, chosen?: Agent) {
    const starts = !findTab(state.tabs, item);
    if (!canStart(item) || (starts && state.preparing)) return;
    const choices = chosen ? [chosen] : agents.selected();
    if (starts && choices.length > 1) {
      return set({ panel: { kind: "handOff", item, agents: choices } });
    }
    if (starts) set({ preparing: item.id, message: null });
    try {
      await openAgent(item, choices[0]);
    } catch (e) {
      say(`Could not start "${tabName(item)}": ${explain(e)}`, true);
    }
    if (starts) set({ preparing: null });
    await updateTabs();
  }

  const openSettings = () => set({ panel: { kind: "settings", agents: agents.all() } });
  return {
    handOff: (item: Pull) => handOff(item),
    openSettings,
    async pickAgent(agent: Agent) {
      const { panel } = state;
      if (panel?.kind === "settings") {
        agents.toggle(agent);
        return openSettings();
      }
      set({ panel: null });
      if (panel) await handOff(panel.item, agent);
    },
    closePanel: () => set({ panel: null }),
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
        say(`Added. It's in the command palette as "GitHub PRs".`);
      } catch (e) {
        say(`This list wasn't added. ${explain(e)}`, true);
      }
    },
  };
}
