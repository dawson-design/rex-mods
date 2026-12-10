// Adds the list to Rex, so it's in the command palette and comes back after a restart.

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { errorCode, Failure, type Run, readJson } from "../program.ts";
import { rexWith } from "./command.ts";
import ADDON from "./rex-github-prs.lua" with { type: "text" };

export type Addon = Readonly<{ isAdded: () => Promise<boolean>; add: () => Promise<void> }>;

const LOAD_ADDON = `require("rex-github-prs")`;
const Config = z.object({ path: z.string() });

// Rex prints this even when the config has mistakes. null when there's no answer.
async function configPath(run: Run) {
  const { stdout } = await run(["rex", "config", "check", "--json"]);
  return readJson(Config, stdout)?.path ?? null;
}

const read = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : null);

function save(path: string, text: string) {
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  } catch (e) {
    throw new Failure(`${path} can't be changed (${errorCode(e)}).`);
  }
}

export const createAddon = (run: Run): Addon => ({
  // When Rex doesn't say where its config is, the list can't be added, so it isn't offered.
  async isAdded() {
    const init = await configPath(run);
    const lines = init === null ? [LOAD_ADDON] : (read(init) ?? "").split("\n");
    return lines.some((line) => line.trim() === LOAD_ADDON);
  },

  async add() {
    const init = await configPath(run);
    if (init === null) throw new Failure("Rex didn't say where its config is.");
    const rex = rexWith(run);
    const addon = join(dirname(init), "rex-github-prs.lua");
    save(addon, ADDON);
    await rex("config", "check", addon);
    await loadFrom(run, init);
    await run(["rex", "window", "rename", "GitHub PRs"]); // so the command palette goes to this list, if it can
  },
});

// The line goes first in init.lua, where it's valid whatever the file ends with. If Rex
// can't load the result, init.lua goes back to what it was.
async function loadFrom(run: Run, init: string) {
  const before = read(init);
  save(init, `${LOAD_ADDON}\n${before ?? ""}`);
  try {
    await rexWith(run)("config", "reload");
  } catch (e) {
    if (before === null) rmSync(init);
    else save(init, before);
    await run(["rex", "config", "reload"]);
    throw e;
  }
}
