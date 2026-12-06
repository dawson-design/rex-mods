// What rex-bots adds to Rex's config, and how each new version of the list brings it up to date.

import { explain, Failure, type Run } from "../../shared/program.ts";
import {
  type Addon,
  createAddon,
  loadsMod,
  type Mod,
  readAddon,
  updateAddon,
} from "../../shared/rex/addon.ts";
import { rexWith } from "../../shared/rex/command.ts";
import { VERSION } from "../../shared/version.ts";
import { findRunning, RUNNING, type Sleep, stopRunning } from "../background.ts";
import ADDON from "./rex-bots.lua" with { type: "text" };

// What an update did. "old program running": it wrote rex-bots.lua, but the program that
// started bots before didn't stop, so Rex can't start this version's.
export type Updated = "unchanged" | "updated" | "old program running";

// Where the list stands in Rex's config. "can't be added": Rex didn't say where its config is.
export type AddonState = "added" | "not added" | "can't be added";

// state: where the list stands in Rex's config. update: brings what it added up to date, and
// throws a Failure that says whether rex-bots.lua was updated when it can't.
export type RexBotsAddon = Addon &
  Readonly<{ state: () => Promise<AddonState>; update: () => Promise<Updated> }>;

// Addon's isAdded says yes when Rex doesn't say where its config is, as the list can't be added
// then, but the list mustn't take that to mean Rex starts bots.
async function stateOf(run: Run, mod: Mod): Promise<AddonState> {
  const loads = await loadsMod(run, mod);
  if (loads === null) return "can't be added";
  return loads ? "added" : "not added";
}

const luaString = (text: string) => `"${text.replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\n")}"`;

// The PATH saved in rex-bots.lua, as the Lua string it's written as. A file from before the
// background program has none.
const savedPath = (lua: string) => lua.match(/\bPATH = ("(?:[^"\\\n]|\\.)*")/)?.[1] ?? null;

// path: a Lua string.
const modWith = (path: string): Mod => ({
  name: "rex-bots",
  label: "Bots",
  lua: ADDON.replace("@VERSION@", () => VERSION)
    .replaceAll("@RUNNING@", () => RUNNING)
    .replace('"@PATH@"', () => path),
});

const couldntReload = (e: unknown) =>
  new Failure(
    `rex-bots.lua is up to date, but Rex couldn't reload it (${explain(e)}). To load it, run: rex config reload`,
  );

// Rex can fail to reload its config once the new file is in place, and then the file isn't put
// back, so what's there says which went wrong.
async function write(run: Run, mod: Mod) {
  try {
    return await updateAddon(run, mod);
  } catch (e) {
    if ((await readAddon(run, mod)) === mod.lua) throw couldntReload(e);
    throw new Failure(`rex-bots.lua in Rex's config wasn't updated. ${explain(e)}`);
  }
}

// Rex starts the background program when it loads its config, but not while one is running, so
// the old one is stopped once Rex has the new file, and Rex loads it again.
async function update(run: Run, mod: Mod, sleep: Sleep): Promise<Updated> {
  const old = await findRunning(run);
  if (!(await write(run, mod))) return "unchanged";
  if (old.length === 0) return "updated";
  if (!(await stopRunning(run, old, sleep))) return "old program running";
  await rexWith(run)("config", "reload").catch((e: unknown) => {
    throw couldntReload(e);
  });
  return "updated";
}

// path: the list's own PATH. The PATH saved when the list was added stays, so where you open the
// list from changes nothing. sleep: waits while the old program stops.
export async function rexBotsAddon(
  run: Run,
  path: string,
  sleep: Sleep = Bun.sleep,
): Promise<RexBotsAddon> {
  const own = modWith(luaString(path));
  const saved = savedPath((await readAddon(run, own)) ?? "");
  const mod = saved ? modWith(saved) : own;
  const addon = createAddon(run, mod);
  return { ...addon, state: () => stateOf(run, mod), update: () => update(run, mod, sleep) };
}
