// Puts the list on screen, and keeps checking for bots that are due.

import type { CliRenderer } from "@opentui/core";
import { render } from "@opentui/solid";
import { createAddon } from "../shared/rex/addon.ts";
import { RUNNING } from "./background.ts";
import type { Computer } from "./check.ts";
import { createList } from "./list.ts";
import ADDON from "./rex/rex-bots.lua" with { type: "text" };
import { BotsPage } from "./screen/list.tsx";

// Keeps calling until the function it returns is called.
export type Every = (act: () => unknown) => () => void;
export const everyHalfMinute: Every = (act) => {
  const timer = setInterval(act, 30 * 1000);
  return () => clearInterval(timer);
};

// addable: whether this is the installed program. Only that can be added to Rex, and only that
// writes the skill.
// path: the PATH the background program gets, which finds rex, claude and rex-bots.
type Options = Computer &
  Readonly<{
    renderer: CliRenderer;
    every: Every;
    addable: boolean;
    path: string;
  }>;

const luaString = (text: string) => `"${text.replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\n")}"`;

export async function start(options: Options) {
  const { renderer, every, addable, path, ...computer } = options;
  const lua = ADDON.replace("@RUNNING@", () => RUNNING).replace('"@PATH@"', () => luaString(path));
  const mod = { name: "rex-bots", label: "Bots", lua };
  const list = createList(computer, addable ? createAddon(computer.run, mod) : null);
  await list.load();
  await list.check();
  renderer.once("destroy", every(list.check));
  await render(() => <BotsPage list={list} />, renderer);
}
