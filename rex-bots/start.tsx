// Puts the list on screen, keeps checking for bots that are due, and keeps the list's tab in Rex
// and each bot's row up to date.

import type { CliRenderer } from "@opentui/core";
import { render } from "@opentui/solid";
import { createEffect, createRoot } from "solid-js";
import { followTheme } from "../shared/screen/parts.tsx";
import type { Sleep } from "./background.ts";
import type { Computer } from "./check.ts";
import { createList, type List } from "./list.ts";
import { rexBotsAddon } from "./rex/config.ts";
import { changesOnly, type Report, tabStatus } from "./rex/status.ts";
import { BotsPage } from "./screen/list.tsx";
import { type Follow, watchBots } from "./watch.ts";

// Keeps calling until the function it returns is called.
export type Every = (act: () => unknown) => () => void;
// How often the list and the background program check for bots that are due.
export const everyHalfMinute: Every = (act) => {
  const timer = setInterval(act, 30 * 1000);
  return () => clearInterval(timer);
};

// addable: whether this is the installed program. Only that can be added to Rex, and only that
// writes the skill.
// path: the PATH the background program gets, which finds rex, claude and rex-bots.
// report: tells Rex what the list's own tab shows.
// follow: Rex's events in a session, or the server's own when it's null.
// sleep: waits while an upgrade stops the old background program, and before the list follows
// Rex's events again.
type Options = Computer &
  Readonly<{
    renderer: CliRenderer;
    every: Every;
    addable: boolean;
    path: string;
    report: Report;
    follow: (session: string | null) => Follow;
    sleep?: Sleep;
  }>;

// Until the function it returns is called, which leaves the tab unmarked.
function markTab(list: List, report: Report) {
  const mark = changesOnly(report);
  const dispose = createRoot((dispose) => {
    createEffect(() => mark(tabStatus(list.problem())));
    return dispose;
  });
  return () => {
    dispose();
    report({ state: "clear" });
  };
}

/**
 * Puts the list on screen, and keeps it and the list's tab in Rex up to date until the renderer
 * is destroyed. Once it has checked for bots that are due, it brings what it added to Rex up to
 * date, which can swap the program that starts bots.
 * @param options what the list needs, as Options says.
 * @returns a function that resolves once the list has finished any check or Run now it started,
 * which the program waits for before it ends.
 */
export async function start(options: Options) {
  const { renderer, every, addable, path, report, follow, sleep, ...computer } = options;
  const addon = addable ? rexBotsAddon(computer.run, path, { home: computer.home, sleep }) : null;
  const list = createList(computer, addon);
  // An upgrade can wait for the old program that starts bots to stop, so the list and its bots
  // are on screen first.
  await followTheme(renderer);
  await render(() => <BotsPage list={list} />, renderer);
  await list.load();
  await list.check();
  if (renderer.isDestroyed) return list.finished; // closed meanwhile
  renderer.once("destroy", every(list.check));
  renderer.once("destroy", markTab(list, report));
  renderer.once("destroy", watchBots(computer.run, follow, list.lookAtTabs, sleep));
  await list.upgrade();
  return list.finished;
}
