// What rex-bots adds to Rex's config, and how each new version of the list brings it up to date.

import type { Run } from "../../shared/program.ts";
import {
  type Addon,
  createAddon,
  type Mod,
  readAddon,
  updateAddon,
} from "../../shared/rex/addon.ts";
import { rexWith } from "../../shared/rex/command.ts";
import { VERSION } from "../../shared/version.ts";
import { findRunning, RUNNING, stopRunning } from "../background.ts";
import ADDON from "./rex-bots.lua" with { type: "text" };

// update: resolves with whether it wrote rex-bots.lua.
export type RexBotsAddon = Addon & Readonly<{ update: () => Promise<boolean> }>;

const luaString = (text: string) => `"${text.replace(/[\\"]/g, "\\$&").replace(/\n/g, "\\n")}"`;

// The PATH saved in rex-bots.lua, as the Lua string it's written as. A file from before the
// background program has none.
const savedPath = (lua: string) => lua.match(/\bPATH = ("(?:[^"\\\n]|\\.)*")/)?.[1] ?? null;

// path: a Lua string.
const modWith = (path: string): Mod => ({
  name: "rex-bots",
  label: "Bots",
  lua: ADDON.replace("@VERSION@", () => VERSION)
    .replace("@RUNNING@", () => RUNNING)
    .replace('"@PATH@"', () => path),
});

// Rex starts the background program when it loads its config, but not while one is running, so
// the old one is stopped once Rex has the new file, and Rex loads it again.
async function update(run: Run, mod: Mod) {
  const old = await findRunning(run);
  if (!(await updateAddon(run, mod))) return false;
  if (old.length === 0) return true;
  await stopRunning(run, old);
  await rexWith(run)("config", "reload");
  return true;
}

// path: the list's own PATH. The PATH saved when the list was added stays, so where you open the
// list from changes nothing.
export async function rexBotsAddon(run: Run, path: string): Promise<RexBotsAddon> {
  const own = modWith(luaString(path));
  const saved = savedPath((await readAddon(run, own)) ?? "");
  const mod = saved ? modWith(saved) : own;
  return { ...createAddon(run, mod), update: () => update(run, mod) };
}
