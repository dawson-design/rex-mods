// Puts the list on screen, keeps checking for bots that are due, and keeps the list's tab in Rex
// and each bot's row up to date.

import type { CliRenderer } from "@opentui/core";
import { render } from "@opentui/solid";
import { createEffect, createRoot } from "solid-js";
import { createAddon } from "../shared/rex/addon.ts";
import type { Follow } from "../shared/rex/command.ts";
import { RUNNING } from "./background.ts";
import type { Computer } from "./check.ts";
import { createList, type List } from "./list.ts";
import ADDON from "./rex/rex-bots.lua" with { type: "text" };
import { changesOnly, type Report, tabStatus } from "./rex/status.ts";
import { BotsPage } from "./screen/list.tsx";
import { watchBots } from "./watch.ts";

// Keeps calling until the function it returns is called.
export type Every = (act: () => unknown) => () => void;
export const everyHalfMinute: Every = (act) => {
  const timer = setInterval(act, 30 * 1000);
  return () => clearInterval(timer);
};

// addable: whether this is the installed program. Only that can be added to Rex, and only that
// writes the skill.
// path: the PATH the background program gets, which finds rex, claude and rex-bots.
// report: tells Rex what the list's own tab shows.
// follow: Rex's events in a session, or the server's own when it's null.
type Options = Computer &
  Readonly<{
    renderer: CliRenderer;
    every: Every;
    addable: boolean;
    path: string;
    report: Report;
    follow: (session: string | null) => Follow;
  }>;

const luaString = (text: string) => `"${text.replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\n")}"`;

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

export async function start(options: Options) {
  const { renderer, every, addable, path, report, follow, ...computer } = options;
  const lua = ADDON.replace("@RUNNING@", () => RUNNING).replace('"@PATH@"', () => luaString(path));
  const mod = { name: "rex-bots", label: "Bots", lua };
  const list = createList(computer, addable ? createAddon(computer.run, mod) : null);
  await list.load();
  await list.check();
  renderer.once("destroy", every(list.check));
  renderer.once("destroy", markTab(list, report));
  renderer.once("destroy", watchBots(computer.run, follow, list.lookAtTabs));
  await render(() => <BotsPage list={list} />, renderer);
}
