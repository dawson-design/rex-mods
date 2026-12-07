// Adds a mod to Rex, so it's in the command palette and comes back after a restart, and keeps
// what it added up to date when a new version of the mod starts.

import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  type Stats,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import { errorCode, explain, Failure, firstLine, type Run, readJson } from "../program.ts";
import { rexWith } from "./command.ts";

export type Addon = Readonly<{ isAdded: () => Promise<boolean>; add: () => Promise<void> }>;

// name: the mod's program. label: its tab's name in Rex. lua: what's added to Rex's config.
export type Mod = Readonly<{ name: string; label: string; lua: string }>;

const Config = z.object({ path: z.string() });

// Rex prints this even when the config has mistakes. null when there's no answer.
async function configPath(run: Run) {
  const { stdout } = await run(["rex", "config", "check", "--json"]);
  return readJson(Config, stdout)?.path ?? null;
}

// The first error in what Rex printed about its config, as Rex put it, or null when there's
// none. Rex prints each problem on a line of its own that starts with how bad it is, such as
// `error init.lua:4: unexpected symbol` or `error: ...`.
const firstError = (report: string) =>
  report.split("\n").find((line) => /^error[ :]/.test(line)) ?? null;

// Runs `rex config` with args, as rexWith does. When Rex finds errors in the config, the Failure
// gives the first, as Rex's stderr says only that there were some.
async function rexConfig(run: Run, ...args: string[]) {
  let report: string | null = null; // what this command printed, not any later one rexWith runs
  const keepingReport: Run = async (argv, options) => {
    const result = await run(argv, options);
    report ??= result.stdout;
    return result;
  };
  try {
    return await rexWith(keepingReport)("config", ...args);
  } catch (e) {
    const error = firstError(report ?? "");
    throw error === null ? e : new Failure(`Rex: ${error}`);
  }
}

/**
 * Has Rex's server read its config again, as `rex config reload` does.
 * @param run runs rex.
 * @returns what Rex printed.
 * @throws Failure, saying why Rex couldn't: the first error Rex found in the config, in Rex's
 * words, since its stderr says only that there were errors, or what rexWith says otherwise.
 */
export const reloadConfig = (run: Run) => rexConfig(run, "reload");

// What the file at path holds, or null when there's none. Throws a Failure that names path when
// it can't be read, as when it's a folder.
function read(path: string) {
  try {
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  } catch (e) {
    throw new Failure(`${path} can't be read (${errorCode(e)}).`);
  }
}

const cantChange = (path: string, e: unknown) =>
  new Failure(`${path} can't be changed (${errorCode(e)}).`);

const isLink = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink();

// The file that writing to path changes: the one a link leads to, or path itself. A link to a
// file not made yet is followed, through any other links, to where that file will be, so its
// folder can be made first. Stops after 40 links, as Linux does, so a loop of links ends.
function fileAt(path: string) {
  let file = path;
  for (let links = 0; links < 40 && !existsSync(file) && isLink(file); links++) {
    // A relative link starts from the folder the link is really in, as the system reads it.
    file = resolve(realpathSync(dirname(file)), readlinkSync(file));
  }
  return existsSync(file) ? realpathSync(file) : file;
}

const canWrite = (path: string) => {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
};

// Whether a new file can take the place of target, the file path leads to, without breaking
// what the person set up: its folder can be written to, the file has no other name (a hard
// link) that would keep the old text, and path isn't a link to a file not made yet. There's no
// old text there for another list to read, so writing into target does as well, and it can't
// take the link's place even where fileAt stopped at a link. stats: target's, or null when
// there's no file there.
const canReplace = (path: string, target: string, stats: Stats | null) =>
  canWrite(dirname(target)) && (stats ? stats.nlink === 1 : !isLink(path));

// The folders mkdirSync made for folder, deepest first. first: the first one it made, or
// undefined when it made none.
function foldersMade(folder: string, first: string | undefined) {
  const made: string[] = [];
  for (let at = folder; first !== undefined; at = dirname(at)) {
    made.push(at);
    if (at === first || at === dirname(at)) break;
  }
  return made;
}

// Writes the whole file at once where it can: the text goes to a new file beside it, which then
// takes its place, so another list reading it at the same moment reads all of the old text or
// all of the new. Where a new file would break something, as canReplace says, the text goes
// into the file itself, so a list reading it at that instant can see part of it: a new file
// would break a hard link, and fail in a folder the list can't write to. A link is followed, so
// it stays a link, and the file keeps its permissions. A file that can't be written to, such as
// a read-only one, is left as it is.
// Returns the folders it made for the file, deepest first, so that putting it back can take
// them away too. Throws a Failure that names path when the file can't be written.
function save(path: string, text: string | Uint8Array) {
  let temp: string | null = null;
  try {
    const target = fileAt(path);
    const made = foldersMade(dirname(target), mkdirSync(dirname(target), { recursive: true }));
    const stats = existsSync(target) ? statSync(target) : null;
    if (stats) accessSync(target, constants.W_OK);
    if (!canReplace(path, target, stats)) {
      writeFileSync(target, text);
      return made;
    }
    temp = `${target}.${process.pid}.new`;
    writeFileSync(temp, text);
    if (stats) chmodSync(temp, stats.mode & 0o7777);
    renameSync(temp, target);
    return made;
  } catch (e) {
    if (temp && existsSync(temp)) rmSync(temp);
    throw cantChange(path, e);
  }
}

// Deletes the file path leads to, so a link to a file not made yet goes back to being one. made:
// the folders saving it made, deepest first, which go too while they're empty. One that isn't,
// as when something else was put there since, stays, with those above it.
function remove(path: string, made: readonly string[]) {
  try {
    rmSync(fileAt(path));
    for (const folder of made) {
      if (readdirSync(folder).length > 0) break;
      rmdirSync(folder);
    }
  } catch (e) {
    throw cantChange(path, e);
  }
}

const loadLine = ({ name }: Mod) => `require("${name}")`;
const loadsFrom = (init: string, mod: Mod) =>
  (read(init) ?? "").split("\n").some((line) => line.trim() === loadLine(mod));
const addonPath = (init: string, { name }: Mod) => join(dirname(init), `${name}.lua`);

/**
 * Whether Rex's config loads the mod, from one answer from Rex.
 * @param run runs rex.
 * @param mod the mod.
 * @returns whether init.lua loads it, or null when Rex doesn't say where its config is, so the
 * mod can't be added.
 * @throws Failure, naming init.lua, when it can't be read.
 */
export async function loadsMod(run: Run, mod: Mod): Promise<boolean | null> {
  const init = await configPath(run);
  return init === null ? null : loadsFrom(init, mod);
}

export const createAddon = (run: Run, mod: Mod): Addon => ({
  // When Rex doesn't say where its config is, the mod can't be added, so it isn't offered.
  async isAdded() {
    return (await loadsMod(run, mod)) ?? true;
  },

  async add() {
    const init = await configPath(run);
    if (init === null) throw new Failure("Rex didn't say where its config is.");
    const addon = addonPath(init, mod);
    save(addon, mod.lua);
    await rexConfig(run, "check", addon);
    await loadFrom(run, init, loadLine(mod));
    await run(["rex", "window", "rename", mod.label]); // so the command palette goes to this tab, if it can
  },
});

// The line goes first in init.lua, where it's valid whatever the file ends with. If Rex
// can't load the result, init.lua goes back to what it was.
async function loadFrom(run: Run, init: string, line: string) {
  const text = read(init);
  const made = save(init, `${line}\n${text ?? ""}`);
  await reloadOrPutBack(run, init, { text, made });
}

// A file as it was before the list saved over it. text: what it held, or null when there was
// none. made: the folders saving it made, deepest first.
type Before = Readonly<{ text: string | Uint8Array | null; made: readonly string[] }>;

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

// Puts the file back as it was, after Rex turned the change down for why, with no folder left
// that the list made for it. When it can't, throws a Failure that gives both reasons, so the one
// Rex gave isn't lost.
function putBack(path: string, { text, made }: Before, why: unknown) {
  try {
    if (text === null) remove(path, made);
    else save(path, text);
  } catch (e) {
    throw new Failure(`${sentence(explain(why))} The old file couldn't be put back: ${explain(e)}`);
  }
}

// Has Rex reload its config with the file as it now is. When Rex can't, the file goes back to
// what it held, and Rex reloads that, if it can. Whatever comes of that reload, even no answer
// in time, the reason given is why the first one failed.
async function reloadOrPutBack(run: Run, path: string, before: Before) {
  try {
    await reloadConfig(run);
  } catch (e) {
    putBack(path, before, e);
    await run(["rex", "config", "reload"]).catch(() => null);
    throw e;
  }
}

// Writes mod.lua over the mod's file beside init.lua when the mod is added to Rex and the file
// holds something else, as after an upgrade, then has Rex reload its config. Does nothing when
// the mod isn't added, or Rex doesn't say where its config is. Call it from the installed
// program only, as with add. Resolves with whether it wrote the file. Throws a Failure that says
// why when the file can't be written, or when Rex can't load the new file or reload with it. The
// file is then put back as it was, byte for byte, so the next start tries again; Rex reloads it
// only when the reload was what failed.
export async function updateAddon(run: Run, mod: Mod): Promise<boolean> {
  const init = await configPath(run);
  if (init === null || !loadsFrom(init, mod)) return false;
  const addon = addonPath(init, mod);
  const text = existsSync(addon) ? readFileSync(addon) : null;
  if (text?.equals(Buffer.from(mod.lua))) return false;
  const before = { text, made: save(addon, mod.lua) };
  await checkOrPutBack(run, addon, before);
  await reloadOrPutBack(run, addon, before);
  return true;
}

// Copies the mod's file beside init.lua when it holds what no version of the mod wrote, as when
// the person changed it, so that writing mod.lua over it doesn't lose their changes. The copy
// has the same name with .bak added, or .2.bak, .3.bak and so on when an earlier copy holds
// other changes, so those aren't lost either. A copy that already holds the same text, as when
// an update went wrong and is tried again, is used as it is. shipped: the file as each released
// version wrote it. Resolves with the copy's path, or null when there's nothing to keep: the mod
// isn't added, Rex doesn't say where its config is, there's no file, or it holds mod.lua or one
// of shipped. Throws a Failure when the copy can't be written.
export async function keepChanges(
  run: Run,
  mod: Mod,
  shipped: readonly string[],
): Promise<string | null> {
  const init = await configPath(run);
  if (init === null || !loadsFrom(init, mod)) return null;
  const addon = addonPath(init, mod);
  const text = read(addon);
  if (text === null || text === mod.lua || shipped.includes(text)) return null;
  for (let n = 1; ; n++) {
    const copy = n === 1 ? `${addon}.bak` : `${addon}.${n}.bak`;
    const held = read(copy);
    if (held === null) save(copy, text);
    if (held === null || held === text) return copy;
  }
}

/**
 * Moves a mod that was added to Rex under an old name to its new one: Rex's config then loads
 * to.lua, written beside init.lua, in place of the old file, and init.lua's line that loaded the
 * old name loads the new one. When the old file holds what no version wrote, as when the person
 * changed it, a copy is kept first, as keepChanges keeps one. Once Rex has reloaded, the old file
 * is deleted. Call it from the installed program only, as with add.
 * @param run runs rex.
 * @param from the mod as it was named, with the file its last version wrote as lua.
 * @param to the mod as it's named now.
 * @param shipped the old file as each released version wrote it.
 * @returns null when there was nothing to move: Rex doesn't say where its config is, or init.lua
 * doesn't load the old name. Otherwise, the path of the copy of the old file, or null in kept
 * when it needed none.
 * @throws Failure, saying why, when a file can't be read or written, or Rex can't load the new
 * file or reload with it. init.lua and the new file are then put back as they were, and the old
 * file is left, so the next start tries again.
 */
export async function renameAddon(
  run: Run,
  from: Mod,
  to: Mod,
  shipped: readonly string[],
): Promise<Readonly<{ kept: string | null }> | null> {
  const init = await configPath(run);
  if (init === null || !loadsFrom(init, from)) return null;
  const kept = await keepChanges(run, from, shipped);
  const addon = addonPath(init, to);
  const before = {
    text: existsSync(addon) ? readFileSync(addon) : null,
    made: save(addon, to.lua),
  };
  await checkOrPutBack(run, addon, before);
  const initText = read(init) ?? "";
  const initBefore = { text: initText, made: save(init, loadingInstead(initText, from, to)) };
  try {
    await reloadOrPutBack(run, init, initBefore);
  } catch (e) {
    putBack(addon, before, e);
    throw e;
  }
  const old = addonPath(init, from);
  if (existsSync(old)) remove(old, []);
  return { kept };
}

// init.lua with the line that loads from in its place loading to, and only the first line that
// loads to kept, as when the person had added both.
function loadingInstead(init: string, from: Mod, to: Mod) {
  const lines = init
    .split("\n")
    .map((line) => (line.trim() === loadLine(from) ? loadLine(to) : line));
  const first = lines.findIndex((line) => line.trim() === loadLine(to));
  return lines.filter((line, at) => at === first || line.trim() !== loadLine(to)).join("\n");
}

// What the mod's file beside init.lua holds, as it stands, so a mod can carry something saved
// there over to the lua it writes next. null when the mod isn't added to Rex, Rex doesn't say
// where its config is, or there's no file. Reads mod.name only.
export async function readAddon(run: Run, mod: Mod): Promise<string | null> {
  const init = await configPath(run);
  if (init === null || !loadsFrom(init, mod)) return null;
  return read(addonPath(init, mod));
}

// source: the file and line, such as rex-prs.lua:12, when Rex knows them.
const Checked = z.object({
  diagnostics: z.array(
    z.object({ severity: z.string(), source: z.string().optional(), message: z.string() }),
  ),
});

// Why Rex can't load the file, or null when it can. Rex writes the error in its report, with
// where it is when it knows, and on stderr says only that there was one. An error in the report
// counts whatever the exit code, and so does an exit code other than 0 with none, as when rex is
// killed.
async function loadError(run: Run, path: string) {
  const { code, stdout, stderr } = await run(["rex", "config", "check", "--json", path]);
  const errors = readJson(Checked, stdout)?.diagnostics ?? [];
  const reported = errors.find(({ severity }) => severity === "error");
  if (reported) {
    const where = reported.source ? `${reported.source}: ` : "";
    return `Rex: ${`${where}${reported.message}`.replace(/\s+/g, " ")}`;
  }
  if (code === 0) return null;
  const said = firstLine(stderr);
  return said ? `Rex: ${said}` : `Rex exited with code ${code} and didn't say why.`;
}

// before: the file as it was, which it goes back to when Rex can't load it.
async function checkOrPutBack(run: Run, addon: string, before: Before) {
  try {
    const error = await loadError(run, addon);
    if (error !== null) throw new Failure(error);
  } catch (e) {
    putBack(addon, before, e);
    throw e;
  }
}
