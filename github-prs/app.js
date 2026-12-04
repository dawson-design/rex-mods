// The list's state, and what each click and key does to it.

import {
  FeedError, REFRESH_MS, announcements, arrivals, forgetStale, isNew, markItems, moveSelection, selectionAfter,
} from "./logic/feed.js";
import { VIEWS } from "./logic/list.js";
import { ReviewError, canStart, findReviewTab, reviewTabName } from "./logic/review.js";
import { createScreen } from "./screen.js";
import { screenView, tabStatus, visible } from "./view.js";

const explain = (e) => (e instanceof FeedError || e instanceof ReviewError ? e.message : `Unexpected error: ${e?.message ?? e}`);

// report: tells Rex what to show on this list's tab.
// addon: adds this list to Rex, or null when it can't be. onSwitch: goes back to choosing an
// account, or null when there's only one.
export function startApp({ renderer, system, store, report, addon = null, onSwitch = null }) {
  const shown = new Set(); // keys of announcements since start, so nothing is announced twice
  let news = []; // announcements about PRs that are still new, latest first
  let state = {
    host: system.host, feed: { kind: "loading" }, refreshing: false, marks: store.load(), view: "review", query: "",
    current: null, // the row the pointer or the arrow keys are on, which the keys act on
    tabs: [], preparing: null, message: null, canSwitch: onSwitch !== null,
    offer: "later", // whether to ask about adding this list to Rex: later, asking or answered
  };
  let closed = false; // a refresh can finish after the screen is gone
  const set = (change) => { state = { ...state, ...change }; if (!closed) screen.show(screenView(state, Date.now())); };
  const find = (id) => visible(state).find((item) => item.id === id);
  const say = (text, bad = false) => set({ message: { text, bad } });

  async function refresh() {
    if (state.refreshing) return;
    set({ refreshing: true });
    try {
      const feed = await system.loadFeed();
      if (closed) return;
      loaded(feed);
    } catch (e) { failed(explain(e)); }
    await updateTabs();
    set({ refreshing: false });
    if (addon && state.offer === "later" && state.feed.kind === "ready") set({ offer: (await addon.isAdded()) ? "answered" : "asking" });
  }

  // One look at a time, so an older answer can't replace a newer one.
  let [looking, again] = [false, false];
  async function updateTabs() {
    again = true;
    if (looking) return;
    looking = true;
    while (again) { again = false; set({ tabs: await system.tabs() }); }
    looking = false;
  }

  // The first feed after a start is the baseline, so only later arrivals are announced.
  function loaded({ items, truncated }) {
    const firstRun = !store.exists(); // when everything already there counts as seen
    const marks = store.update((saved) => (firstRun ? markItems(saved, items, "seen") : forgetStale(saved, items)));
    const arrived = state.feed.kind === "ready" ? arrivals(shown, items, marks) : [];
    for (const { key } of announcements(items)) shown.add(key);
    set({ marks, feed: { kind: "ready", items, truncated, fetchedAt: new Date() }, message: null });
    updateTab(arrived);
  }

  // Rex marks the tab until you look at it, so only arrivals may mark it again.
  function updateTab(arrived = []) {
    if (arrived.length === 0 && news.length === 0) return;
    const current = new Set(announcements(state.feed.items.filter((i) => isNew(i, state.marks))).map(({ key }) => key));
    news = [...arrived, ...news].filter(({ key }) => current.has(key));
    if (arrived.length > 0 || news.length === 0) report(tabStatus(news));
  }

  // A failed refresh leaves the last good feed on screen.
  function failed(error) {
    if (state.feed.kind === "ready") say(`Refresh failed: ${error}`, true);
    else set({ feed: { kind: "failed", error } });
  }

  // value: "seen" (no longer new) or "done" (acked: hidden until new activity).
  function mark(items, value) {
    set({ marks: store.update((saved) => markItems(saved, items, value)) });
    updateTab();
  }

  // Marking the current item moves on to the next one, for working down the list.
  function markAndMove(item, value) {
    if (item.id === state.current) set({ current: selectionAfter(visible(state), item.id) });
    mark([item], value);
  }

  async function openUrl(item) {
    try { await system.openUrl(item.url); } catch (e) { say(explain(e), true); }
  }

  // Only one PR is set up at a time, but an open tab can always be returned to.
  async function claude(item) {
    const starts = !findReviewTab(state.tabs, item);
    if (!canStart(item) || (starts && state.preparing)) return;
    if (starts) set({ preparing: item.id, message: null });
    try { await system.openClaude(item); }
    catch (e) { say(`Could not start "${reviewTabName(item)}": ${explain(e)}`, true); }
    if (starts) set({ preparing: null });
    await updateTabs();
  }

  async function addToRex() {
    set({ offer: "answered" });
    try { await addon.add(); say(`Added. It's in the command palette as "GitHub PRs".`); }
    catch (e) { say(`This list wasn't added. ${explain(e)}`, true); }
  }

  function switchAccount() {
    stop();
    report(tabStatus([]));
    screen.remove();
    onSwitch();
  }

  function move(delta) {
    set({ current: moveSelection(visible(state), state.current, delta) });
    if (state.current) screen.reveal(state.current);
  }

  function show(view) {
    set({ view, current: null });
    screen.toTop();
  }

  function nextView(delta) {
    const views = Object.keys(VIEWS);
    show(views[Math.max(0, Math.min(views.indexOf(state.view) + delta, views.length - 1))]);
  }

  // Rows pass their id, because a row outlives the item it was first drawn for.
  const withItem = (act) => (id) => { const item = find(id); if (item) act(item); };
  const on = {
    hover: (id) => { if (id !== state.current) set({ current: id }); },
    pick: withItem((item) => { set({ current: item.id }); if (isNew(item, state.marks)) mark([item], "seen"); }),
    open: withItem(openUrl),
    ack: withItem((item) => markAndMove(item, "done")),
    claude: withItem(claude),
    seeAll: () => mark(visible(state).filter((item) => isNew(item, state.marks)), "seen"),
    search: (query) => { set({ query, current: null }); screen.toTop(); },
    notNow: () => set({ offer: "answered" }),
    show, refresh, addToRex, switchAccount,
  };
  const screen = createScreen(renderer, on);

  // The keys belong to the list alone, so typing in the search box can't ack a PR.
  function key(event) {
    if (screen.searching()) {
      if (event.name === "escape") screen.clearSearch();
      if (event.name === "escape" || event.name === "return") { event.preventDefault(); screen.leaveSearch(); }
      return;
    }
    if (event.ctrl || event.meta || event.option) return;
    const item = find(state.current);
    const act = {
      up: () => move(-1), down: () => move(1), left: () => nextView(-1), right: () => nextView(1),
      return: () => item && openUrl(item), space: () => item && markAndMove(item, "seen"),
      a: () => item && markAndMove(item, "done"), c: () => item && claude(item), r: refresh, "/": () => screen.search(),
      s: onSwitch && switchAccount, y: state.offer === "asking" && addToRex, n: state.offer === "asking" && on.notNow,
    }[event.name];
    if (!act) return;
    event.preventDefault();
    act();
  }

  function stop() {
    closed = true;
    clearInterval(timer);
    stopWatching();
    renderer.keyInput.off("keypress", key);
  }

  renderer.keyInput.on("keypress", key);
  set({});
  const timer = setInterval(refresh, REFRESH_MS);
  const stopWatching = system.watchTabs(updateTabs);
  renderer.once("destroy", stop);
  return refresh();
}
