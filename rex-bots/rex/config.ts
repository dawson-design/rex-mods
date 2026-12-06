// What rex-bots adds to Rex's config, and how each new version of the list brings it up to date.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { explain, Failure, type Run, readJson } from "../../shared/program.ts";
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
import {
  forgetProgram,
  forgetSwap,
  isSwapping,
  noteSwap,
  type Program,
  recordedProgram,
  recordProgram,
} from "../files.ts";
import ADDON from "./rex-bots.lua" with { type: "text" };

// What an update did. "old program running": it wrote rex-bots.lua, but the program that
// started bots before didn't stop, so Rex can't start this version's.
export type Updated = "unchanged" | "updated" | "old program running";

// Where the list stands in Rex's config. "can't be added": Rex didn't say where its config is.
export type AddonState = "added" | "not added" | "can't be added";

// state: where the list stands in Rex's config. update: brings what it added up to date, and
// throws a Failure that says whether rex-bots.lua was updated when it can't. swapped: whether a
// swap an update began and couldn't finish is done since, as when you've run what the list said.
export type RexBotsAddon = Addon &
  Readonly<{
    state: () => Promise<AddonState>;
    update: () => Promise<Updated>;
    swapped: () => Promise<boolean>;
  }>;

const Config = z.object({ path: z.string() });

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

// path: a Lua string. version: this program's.
const modWith = (path: string, version: string): Mod => ({
  name: "rex-bots",
  label: "Bots",
  lua: ADDON.replace("@VERSION@", () => version)
    .replaceAll("@RUNNING@", () => RUNNING)
    .replace('"@PATH@"', () => path),
});

const couldntReload = (e: unknown) =>
  new Failure(
    `rex-bots.lua is up to date, but Rex couldn't reload it (${explain(e)}). To load it, run: rex config reload`,
  );

const NOT_UPDATED = "rex-bots.lua in Rex's config wasn't updated.";
const NOT_SWAPPED =
  "rex-bots.lua is up to date, but the swap of the program that starts bots went wrong.";

// An error the list didn't expect, such as from a file it couldn't read, is said as part of what
// it was doing: said, a sentence.
const unexpected =
  (said: string) =>
  (e: unknown): never => {
    throw e instanceof Failure ? e : new Failure(`${said} ${explain(e)}`);
  };

// The swap is noted first, and the recorded program forgotten, so only a program Rex starts from
// the new file records itself. When Rex can't load or reload the new file, it's put back, unless
// that fails too, so what's there says which went wrong. With the old file back, the program Rex
// started from it is current again, so what was noted goes back too.
async function write(run: Run, mod: Mod, home: string) {
  const [recorded, swapping] = [recordedProgram(home), isSwapping(home)];
  noteSwap(home);
  forgetProgram(home);
  try {
    return await updateAddon(run, mod);
  } catch (e) {
    if ((await readAddon(run, mod)) === mod.lua) throw couldntReload(e);
    if (!swapping) forgetSwap(home);
    if (recorded !== null && recordedProgram(home) === null) recordProgram(home, recorded);
    throw new Failure(`${NOT_UPDATED} ${explain(e)}`);
  }
}

// The version that wrote rex-bots.lua, or null for a file from before rex-bots said which.
const writtenBy = (lua: string) => lua.match(/^-- Written by rex-bots (\S+) when /)?.[1] ?? null;

const RELEASE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

// Whether version a is newer than version b, by their numbers. "dev", a program built without a
// version, is newer than any release, and anything else that isn't a release is older.
function isNewer(a: string | null, b: string) {
  if (a === null || a === b || b === "dev") return false;
  if (a === "dev") return true;
  if (!RELEASE.test(a)) return false;
  return !RELEASE.test(b) || Bun.semver.order(a, b) > 0;
}

const isNewerThan = (file: string, version: string) =>
  existsSync(file) && isNewer(writtenBy(readFileSync(file, "utf8")), version);

// rex-bots.lua beside Rex's init.lua, while the list is added to Rex, or null.
async function addedFile(run: Run, addon: Addon) {
  const { stdout } = await run(["rex", "config", "check", "--json"]);
  const init = readJson(Config, stdout)?.path;
  return init && (await addon.isAdded()) ? join(dirname(init), "rex-bots.lua") : null;
}

// Two versions can be installed, and each list brings what's added to Rex up to date as it
// starts, so an older one leaves a newer one's file as it is while Rex runs a newer version's
// program. Once it doesn't, as after you've gone back to the older version, the file is the older
// one's again. program: the program that starts bots, if it recorded itself and is running.
const keepsNewerFile = (file: string, version: string, program: Program | null) =>
  program !== null && isNewer(program.version, version) && isNewerThan(file, version);

// Whether the list is to write rex-bots.lua: it isn't a newer version's to keep, and doesn't
// hold this version's text already.
const isToChange = (file: string, mod: Mod, version: string, program: Program | null) =>
  !keepsNewerFile(file, version, program) &&
  (existsSync(file) ? readFileSync(file, "utf8") : null) !== mod.lua;

// Rex starts the background program when it loads its config, but not while one is running, so
// once the list has written rex-bots.lua, the programs that started bots before are stopped, and
// Rex loads it again. The swap is noted until it's done, so a later start finishes one that
// didn't, as when an old program didn't stop or Rex couldn't reload. Once it's done, a program
// Rex starts again from the same file is left alone, even one that doesn't record its PID. The
// list forgets the recorded program before it changes the file, so only one that Rex started
// from the file since has its PID recorded. File times can't tell which came first, as a clock
// may tick only every few milliseconds, or go back.
async function update(run: Run, mod: Mod, { home, sleep, version }: Where): Promise<Updated> {
  const upToDate = await bringUpToDate(run, mod, { home, version }).catch(unexpected(NOT_UPDATED));
  if (!upToDate || !isSwapping(home)) return "unchanged";
  const { running, wrote } = upToDate;
  return await swap(run, running, { home, sleep, wrote }).catch(unexpected(NOT_SWAPPED));
}

// Writes rex-bots.lua, unless it holds this version's text already, or a newer one's to keep.
// Resolves with the programs that start bots as they were before, and whether it wrote the file,
// or null when the list isn't added to Rex.
async function bringUpToDate(run: Run, mod: Mod, { home, version }: Omit<Where, "sleep">) {
  const file = await addedFile(run, createAddon(run, mod));
  if (!file) return null;
  const running = await findRunning(run);
  const recorded = recordedProgram(home);
  const program = recorded && running.includes(recorded.pid) ? recorded : null;
  const wrote = isToChange(file, mod, version, program) && (await write(run, mod, home));
  return { running, wrote };
}

// Stops the programs that start bots and that Rex didn't start from rex-bots.lua as it is now,
// and has Rex load it again, unless Rex has started this file's program already. running: the
// programs as they were before the list wrote the file, so one Rex has only just started from
// it, before it could record its PID, isn't among them. wrote: whether the list has just written
// the file, and Rex reloaded it.
async function swap(
  run: Run,
  running: readonly string[],
  { home, sleep, wrote }: Readonly<{ home: string; sleep: Sleep; wrote: boolean }>,
): Promise<Updated> {
  const current = recordedProgram(home)?.pid ?? null;
  const old = running.filter((pid) => pid !== current);
  const started = wrote || (current !== null && running.includes(current)); // as when you swapped it
  if (old.length === 0 && started) {
    forgetSwap(home);
    return wrote ? "updated" : "unchanged";
  }
  if (!(await stopRunning(run, old, sleep))) return "old program running";
  await rexWith(run)("config", "reload").catch((e: unknown) => {
    throw couldntReload(e);
  });
  forgetSwap(home);
  return "updated";
}

// Whether the swap is done: the only program that starts bots is one Rex started from
// rex-bots.lua since the list wrote it. The swap is then forgotten.
async function hasSwapped(run: Run, home: string) {
  if (!isSwapping(home)) return false;
  const [running, current] = [await findRunning(run), recordedProgram(home)?.pid];
  if (running.length !== 1 || running[0] !== current) return false;
  forgetSwap(home);
  return true;
}

// home: the person's home folder, where the program that starts bots records its PID. sleep:
// waits while the old program stops. version: this program's.
type Where = Readonly<{ home: string; sleep: Sleep; version: string }>;

/**
 * What rex-bots adds to Rex's config, and how to bring it up to date.
 * @param run runs rex, pgrep and kill.
 * @param path the list's own PATH. The PATH saved when the list was added stays, so where you
 * open the list from changes nothing.
 * @param where the person's home folder, how to wait while an old program stops, and this
 * program's version, which tests can change.
 * @returns the addon, which reads Rex's config again each time it's asked.
 */
export async function rexBotsAddon(
  run: Run,
  path: string,
  options: Readonly<{ home: string; sleep?: Sleep | undefined; version?: string }>,
): Promise<RexBotsAddon> {
  const { home, sleep = Bun.sleep, version = VERSION } = options;
  const own = modWith(luaString(path), version);
  const saved = savedPath((await readAddon(run, own)) ?? "");
  const mod = saved ? modWith(saved, version) : own;
  const addon = createAddon(run, mod);
  const where = { home, sleep, version };
  return {
    ...addon,
    state: () => stateOf(run, mod),
    update: () => update(run, mod, where),
    swapped: () => hasSwapped(run, home),
  };
}
