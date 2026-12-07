// What rex-bots adds to Rex's config, and how each new version of the list brings it up to date.

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import {
  errorCode,
  explain,
  Failure,
  firstLine,
  giveUpAfter,
  type Run,
  readJson,
} from "../../shared/program.ts";
import {
  type Addon,
  createAddon,
  loadsMod,
  type Mod,
  updateAddon,
} from "../../shared/rex/addon.ts";
import { rexWith } from "../../shared/rex/command.ts";
import { VERSION } from "../../shared/version.ts";
import { findRunning, RUNNING, type Sleep, stopRunning } from "../background.ts";
import { REX_ANSWER_MS } from "../check.ts";
import {
  forgetProgram,
  forgetSwap,
  isSwapping,
  noteSwap,
  recordedProgram,
  recordProgram,
} from "../files.ts";
import ADDON from "./rex-bots.lua" with { type: "text" };

// What an update did. "old program running": it wrote rex-bots.lua, but the program that
// started bots before didn't stop, so Rex can't start this version's.
export type Updated = "unchanged" | "updated" | "old program running";

// Where the list stands in Rex's config.
export type AddonState = "added" | "not added";

// state: where the list stands in Rex's config, which throws a Failure that says why when Rex
// doesn't say where its config is. update: brings what it added up to date, and
// throws a Failure that says whether rex-bots.lua was updated when it can't: a SwapNotDone when
// it was. swapped: whether a swap an update began and couldn't finish is done since, as when
// you've run what the list said.
export type RexBotsAddon = Addon &
  Readonly<{
    state: () => Promise<AddonState>;
    update: () => Promise<Updated>;
    swapped: () => Promise<boolean>;
  }>;

const Config = z.object({ path: z.string() });

const CONFIG_QUESTION = ["rex", "config", "check", "--json"];

// Rex says where its config is whenever it answers, even when the config has mistakes, so an
// answer that doesn't say is rex failing. The addon asks with a run that throws a Failure saying
// so, where shared/rex/addon.ts would take it to mean the list can't be added, and the list would
// skip bringing rex-bots.lua up to date without a word.
const sayingWhereConfigIs =
  (run: Run): Run =>
  async (argv, options) => {
    const result = await run(argv, options);
    const asked =
      argv.length === CONFIG_QUESTION.length &&
      CONFIG_QUESTION.every((arg, at) => argv[at] === arg);
    if (!asked || readJson(Config, result.stdout)) return result;
    const said = firstLine(result.stderr || result.stdout);
    const why = said ? `Rex: ${said}` : `Rex exited with code ${result.code} and didn't say why.`;
    throw new Failure(`Rex didn't say where its config is. ${why}`);
  };

// run asks as sayingWhereConfigIs does, so Rex has said where its config is.
async function stateOf(run: Run, mod: Mod): Promise<AddonState> {
  return (await loadsMod(run, mod)) ? "added" : "not added";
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

/**
 * What goes wrong once rex-bots.lua is up to date, so that the swap of the program that starts
 * bots isn't done. The swap stays noted, and swapped says once it's done.
 */
export class SwapNotDone extends Failure {}

const couldntReload = (e: unknown) =>
  new SwapNotDone(
    `rex-bots.lua is up to date, but Rex couldn't reload it (${explain(e)}). To load it, run: rex config reload`,
  );

const NOT_UPDATED = "rex-bots.lua in Rex's config wasn't updated.";
const NOT_SWAPPED =
  "rex-bots.lua is up to date, but the swap of the program that starts bots went wrong.";

// What goes wrong as the list asks Rex before it writes rex-bots.lua, said as why it wasn't.
const notUpdated = (e: unknown): never => {
  throw new Failure(`${NOT_UPDATED} ${explain(e)}`);
};

// An error the list didn't expect, such as from a file it couldn't read, is said as part of what
// it was doing: said, a sentence. As: the kind of Failure it becomes.
const unexpected =
  (said: string, As: typeof Failure = Failure) =>
  (e: unknown): never => {
    throw e instanceof Failure ? e : new As(`${said} ${explain(e)}`);
  };

// Whether the file holds text, or null when it can't be read, other than for not being there.
function holds(file: string, text: string) {
  try {
    return readFileSync(file, "utf8") === text;
  } catch (e) {
    return errorCode(e) === "ENOENT" ? false : null;
  }
}

// The swap is noted first, and the recorded program forgotten, so only a program Rex starts from
// the new file records itself. When Rex can't load or reload the new file, it's put back, unless
// that fails too, so what's there says which went wrong. With the old file back, or none written,
// as when the list is no longer added by then, the program Rex started from the old one is
// current again, so what was noted goes back too. file: rex-bots.lua, which is read back as it
// is, without asking Rex, so nothing else that goes wrong hides why it wasn't updated. When it
// can't be read, which went wrong isn't known, so the swap stays noted for a later start.
async function write(run: Run, mod: Mod, { home, file }: Readonly<{ home: string; file: string }>) {
  const [recorded, swapping] = [recordedProgram(home), isSwapping(home)];
  const undo = () => {
    if (!swapping) forgetSwap(home);
    if (recorded !== null && recordedProgram(home) === null) recordProgram(home, recorded);
  };
  noteSwap(home);
  forgetProgram(home);
  let wrote: boolean;
  try {
    wrote = await updateAddon(run, mod);
  } catch (e) {
    const updated = holds(file, mod.lua);
    if (updated) throw couldntReload(e);
    if (updated === false) undo();
    throw new Failure(`${NOT_UPDATED} ${explain(e)}`);
  }
  if (!wrote) undo();
  return wrote;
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

// rex-bots.lua beside Rex's init.lua, while the list is added to Rex, or null.
async function addedFile(run: Run, addon: Addon) {
  const { stdout } = await run(["rex", "config", "check", "--json"]);
  const init = readJson(Config, stdout)?.path;
  return init && (await addon.isAdded()) ? join(dirname(init), "rex-bots.lua") : null;
}

// Whether the list is to write rex-bots.lua over lua, what it holds, or null when there's no
// file: it isn't a newer version's, and doesn't hold this version's text already. Two versions
// can be installed, and each list brings what's added to Rex up to date as it starts, so an
// older one leaves a newer one's file as it is, whichever program Rex runs from it. That's the
// rex-bots on the saved PATH, which may be the older one while the newer one is still in use, so
// the two lists would swap the file back and forth.
const isToChange = (lua: string | null, mod: Mod, version: string) =>
  !isNewer(writtenBy(lua ?? ""), version) && lua !== mod.lua;

// Rex starts the background program when it loads its config, but not while one is running, so
// once the list has written rex-bots.lua, the programs that started bots before are stopped, and
// Rex loads it again. The swap is noted until it's done, so a later start finishes one that
// didn't, as when an old program didn't stop or Rex couldn't reload. Once it's done, a program
// Rex starts again from the same file is left alone, even one that doesn't record its PID. The
// list forgets the recorded program before it changes the file, so only one that Rex started
// from the file since has its PID recorded. File times can't tell which came first, as a clock
// may tick only every few milliseconds, or go back.
async function update(run: Run, { sleep, ...where }: Where): Promise<Updated> {
  const upToDate = await bringUpToDate(run, where).catch(unexpected(NOT_UPDATED));
  if (!upToDate || !isSwapping(where.home)) return "unchanged";
  const { running, wrote } = upToDate;
  return await swap(run, running, { home: where.home, sleep, wrote }).catch(
    unexpected(NOT_SWAPPED, SwapNotDone),
  );
}

// Writes rex-bots.lua, unless it holds this version's text already, or a newer one's to keep.
// The PATH saved there is read from the file the list is about to write over, so it's the one
// that stays, even when Rex didn't say where the file is earlier on. Resolves with the programs
// that start bots as they were before, and whether it wrote the file, or null when the list
// isn't added to Rex.
async function bringUpToDate(run: Run, { home, path, version }: Omit<Where, "sleep">) {
  const file = await addedFile(run, createAddon(run, modWith(path, version))).catch(notUpdated);
  if (!file) return null;
  const running = await findRunning(run).catch(notUpdated);
  const lua = existsSync(file) ? readFileSync(file, "utf8") : null;
  const mod = modWith(savedPath(lua ?? "") ?? path, version);
  const wrote = isToChange(lua, mod, version) && (await write(run, mod, { home, file }));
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
  const current = recordedProgram(home);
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
  const [running, current] = [await findRunning(run), recordedProgram(home)];
  if (running.length !== 1 || running[0] !== current) return false;
  forgetSwap(home);
  return true;
}

// home: the person's home folder, where the program that starts bots records its PID. sleep:
// waits while the old program stops. path: the list's own PATH, as a Lua string, which
// rex-bots.lua gets when it has none saved. version: this program's.
type Where = Readonly<{ home: string; sleep: Sleep; path: string; version: string }>;

/**
 * What rex-bots adds to Rex's config, and how to bring it up to date. Nothing is read until it's
 * asked, so the list is on screen first, whatever goes wrong.
 * @param run runs rex, pgrep and kill. Each call gives up after REX_ANSWER_MS, as a start's do,
 * so a Rex that hangs is said, and doesn't hold up the list.
 * @param path the list's own PATH, which adding the list saves. Once it's added, the PATH saved
 * in rex-bots.lua stays, read as the file is brought up to date, so where you open the list from
 * changes nothing.
 * @param options the person's home folder, how to wait while an old program stops, and this
 * program's version, which tests can change.
 * @returns the addon, which reads Rex's config again each time it's asked.
 */
export function rexBotsAddon(
  run: Run,
  path: string,
  options: Readonly<{ home: string; sleep?: Sleep | undefined; version?: string }>,
): RexBotsAddon {
  const { home, sleep = Bun.sleep, version = VERSION } = options;
  const where = { home, sleep, path: luaString(path), version };
  const own = modWith(where.path, version);
  const asking = sayingWhereConfigIs(giveUpAfter(REX_ANSWER_MS, run));
  return {
    ...createAddon(asking, own),
    state: () => stateOf(asking, own),
    update: () => update(asking, where),
    swapped: () => hasSwapped(asking, home),
  };
}
