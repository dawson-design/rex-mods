// Puts the list on screen, and keeps checking for bots that are due.

import type { CliRenderer } from "@opentui/core";
import { render } from "@opentui/solid";
import { createAddon } from "../shared/rex/addon.ts";
import type { Computer } from "./check.ts";
import { createList } from "./list.ts";
import ADDON from "./rex/rex-bots.lua" with { type: "text" };
import { BotsPage } from "./screen/list.tsx";

// Keeps calling until the function it returns is called.
type Every = (act: () => unknown) => () => void;
export const everyHalfMinute: Every = (act) => {
  const timer = setInterval(act, 30 * 1000);
  return () => clearInterval(timer);
};

// addable: whether this is the installed program. Only that can be added to Rex.
type Options = Computer & Readonly<{ renderer: CliRenderer; every: Every; addable: boolean }>;

export async function start({ renderer, every, addable, ...computer }: Options) {
  const mod = { name: "rex-bots", label: "Bots", lua: ADDON };
  const list = createList(computer, addable ? createAddon(computer.run, mod) : null);
  await list.load();
  await list.check();
  renderer.once("destroy", every(list.check));
  await render(() => <BotsPage list={list} />, renderer);
}
