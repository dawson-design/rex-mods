// The files the bots and their skill are in, and the one that remembers when each bot started.

import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { errorCode, Failure, readJson } from "../shared/program.ts";
import { parseBots } from "./bot.ts";
import EXAMPLE from "./example/check-github.md" with { type: "text" };
import { Runs } from "./schedule.ts";
import SKILL from "./skill/SKILL.md" with { type: "text" };

// Where Claude looks for skills, and where other agents do.
const SKILL_FOLDERS = [".claude/skills/rex-bots", ".agents/skills/rex-bots"];

const botsFolder = (home: string) => join(home, ".config/rex-bots");
const settingsPath = (home: string) => join(botsFolder(home), ".claude/settings.local.json");
const runsPath = (home: string) => join(home, ".local/state/rex-bots/runs.json");
const lockPath = (home: string) => join(home, ".local/state/rex-bots/starting.lock");
const swapPath = (home: string) => join(home, ".local/state/rex-bots/swapping");
const openingPath = (home: string) => join(home, ".local/state/rex-bots/opening.json");
const programPath = (home: string) => join(home, ".local/state/rex-bots/background.pid");

// Makes the folder the bots are in, if it isn't there, and gives its path.
export function makeBotsFolder(home: string) {
  mkdirSync(botsFolder(home), { recursive: true });
  return botsFolder(home);
}

// Every .md file in the bots' folder, by name, each read as a bot or with its mistake. None
// when there's no folder.
export function readBots(home: string) {
  const folder = botsFolder(home);
  if (!existsSync(folder)) return [];
  const names = readdirSync(folder).filter((name) => name.endsWith(".md"));
  const files = names
    .sort()
    .map((file) => ({ file, text: readFileSync(join(folder, file), "utf8") }));
  return parseBots(files, home);
}

// What the example may run without asking: the two gh commands its prompt starts with.
const EXAMPLE_ALLOWS = { permissions: { allow: ["Bash(gh search prs:*)", "Bash(gh pr view:*)"] } };

// Writes a file that isn't there yet, whole or not at all: one it made and couldn't finish, as
// when the disk fills up, goes, so trying again works. Throws EEXIST when something is there.
function writeNew(path: string, text: string) {
  const file = openSync(path, "wx");
  try {
    writeFileSync(file, text);
  } catch (e) {
    rmSync(path, { force: true });
    throw e;
  } finally {
    closeSync(file);
  }
}

// Where a link leads, when it's a link to nothing, as to a folder not made yet, or null.
function linkToNothing(path: string) {
  try {
    return lstatSync(path).isSymbolicLink() && !existsSync(path) ? readlinkSync(path) : null;
  } catch {
    return null; // and what went wrong before is said
  }
}

// Settings that are already there, even as a link to a file that isn't there yet, are someone's
// own, so they stay as they are. A folder in their place is a mistake to say, not settings, and
// so is a link to nothing in place of the folder they go in.
function writeSettings(path: string) {
  const folder = dirname(path);
  try {
    if (!existsSync(folder)) mkdirSync(folder);
    writeNew(path, `${JSON.stringify(EXAMPLE_ALLOWS, null, 2)}\n`);
  } catch (e) {
    const unwritten = new Failure(`${path} can't be written (${reason(e)}).`);
    if (errorCode(e) !== "EEXIST") throw unwritten;
    const link = linkToNothing(folder);
    if (link)
      throw new Failure(
        `${path} can't be written, as ${basename(folder)} links to ${link}, which isn't there.`,
      );
    const found = lstatSync(path, { throwIfNoEntry: false });
    if (found?.isDirectory()) throw new Failure(`${path} can't be written (EISDIR).`);
    if (!found) throw unwritten;
  }
}

/**
 * Whether Claude's settings are already in the bots' folder, which adding the example keeps as
 * they are, even as a link to a file that isn't there yet.
 * @param home the person's home folder.
 * @returns false when they aren't, or can't be looked at.
 */
export function hasSettings(home: string) {
  try {
    const found = lstatSync(settingsPath(home), { throwIfNoEntry: false });
    return found !== undefined && !found.isDirectory();
  } catch {
    return false; // as when .claude is a file, which adding the example says
  }
}

// An error's code, such as EACCES, or what it says when it has none.
const reason = (e: unknown) =>
  String(errorCode(e) ?? (e instanceof Error ? e.message : e)).replace(/\.$/, "");

/**
 * Adds the example bot, Check GitHub, and settings in the bots' folder that let Claude run its
 * two gh commands without asking. The settings go first, as the offer says the example comes
 * with them.
 * @param home the person's home folder.
 * @throws a Failure that says why when the settings can't be written, and an error from the file
 * system when the bot's file can't be, or is already there.
 */
export function addExample(home: string) {
  const folder = makeBotsFolder(home);
  writeSettings(settingsPath(home));
  writeNew(join(folder, "check-github.md"), EXAMPLE);
}

// Writes the skill where Claude looks for skills, and where other agents do, over what's there.
export function installSkill(home: string) {
  for (const folder of SKILL_FOLDERS) {
    mkdirSync(join(home, folder), { recursive: true });
    writeFileSync(join(home, folder, "SKILL.md"), SKILL);
  }
}

// When the file can't be read, every bot waits for its next time, as a new one does.
export function readRuns(home: string): Runs {
  const path = runsPath(home);
  return (existsSync(path) && readJson(Runs, readFileSync(path, "utf8"))) || {};
}

// Whoever reads the file finds it as it was or as it is now, never half written.
function replaceFile(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.${process.pid}.tmp`, text);
  renameSync(`${path}.${process.pid}.tmp`, path);
}

// Saves the runs as a whole, so a program reading them never finds half a file.
export function saveRuns(home: string, runs: Runs) {
  replaceFile(runsPath(home), JSON.stringify(runs));
}

// file: the bot's file. at: when it started. tabs: the IDs of the bot's tabs before it started.
const Opening = z
  .object({ file: z.string(), at: z.iso.datetime(), tabs: z.array(z.string()).readonly() })
  .readonly();

/** The bot a start is opening a tab for, which a later start looks for if this one stops. */
export type Opening = z.infer<typeof Opening>;

/**
 * Notes the bot a start is about to open a tab for, so that if its program stops before it has
 * saved the run, as when it's killed, the next start can tell whether the tab opened. Only a
 * start that holds the lock, in oneStartAtATime, may note or forget one.
 * @param home the person's home folder.
 * @param opening the bot, when it started, and its tabs before.
 * @throws an error from the file system when the note can't be written.
 */
export function noteOpening(home: string, opening: Opening) {
  replaceFile(openingPath(home), JSON.stringify(opening));
}

/**
 * The bot a start that stopped halfway was opening a tab for.
 * @param home the person's home folder.
 * @returns what noteOpening noted, or null when no start left one, or it can't be read.
 */
export function readOpening(home: string): Opening | null {
  const path = openingPath(home);
  return (existsSync(path) && readJson(Opening, readFileSync(path, "utf8"))) || null;
}

/**
 * Forgets the bot a start was opening a tab for, once its run, or why it didn't start, is saved.
 * @param home the person's home folder.
 * @throws an error from the file system when the note is there but can't be removed.
 */
export function forgetOpening(home: string) {
  rmSync(openingPath(home), { force: true });
}

/**
 * Records the PID of the program that starts bots as it starts, over the last one's, so an
 * upgrade can tell it from a program Rex started before rex-bots.lua last changed.
 * @param home the person's home folder.
 * @param pid the program's PID.
 * @throws an error from the file system when the file can't be written.
 */
export function recordProgram(home: string, pid: string) {
  const path = programPath(home);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, pid);
}

/**
 * The PID the program that starts bots last recorded.
 * @param home the person's home folder.
 * @returns the PID, or null when no program has recorded one since rex-bots.lua last changed,
 * or the file doesn't say.
 * @throws an error from the file system when the file is there but can't be read.
 */
export function recordedProgram(home: string) {
  try {
    const pid = readFileSync(programPath(home), "utf8").trim();
    return /^\d+$/.test(pid) ? pid : null;
  } catch (e) {
    if (errorCode(e) === "ENOENT") return null;
    throw e;
  }
}

/**
 * Forgets the program that starts bots, before rex-bots.lua changes, so that only a program Rex
 * starts from the new file records itself again.
 * @param home the person's home folder.
 * @throws an error from the file system when the file is there but can't be deleted.
 */
export function forgetProgram(home: string) {
  rmSync(programPath(home), { force: true });
}

/**
 * Notes that an upgrade is swapping the program that starts bots for the one Rex starts from a
 * new rex-bots.lua, before it writes the file, so a later start finishes a swap that didn't.
 * @param home the person's home folder.
 * @throws an error from the file system when the note can't be written.
 */
export function noteSwap(home: string) {
  replaceFile(swapPath(home), "");
}

/**
 * Whether an upgrade has begun to swap the program that starts bots, and hasn't finished.
 * @param home the person's home folder.
 * @returns true from when noteSwap notes it until forgetSwap forgets it.
 */
export const isSwapping = (home: string) => existsSync(swapPath(home));

/**
 * Forgets the swap, once the old programs have stopped and Rex has loaded rex-bots.lua again.
 * @param home the person's home folder.
 * @throws an error from the file system when the note is there but can't be removed.
 */
export function forgetSwap(home: string) {
  rmSync(swapPath(home), { force: true });
}

// A start makes only a few rex calls one after another, and each gives up after 10 seconds, so a
// lock this old was left by a program that stopped halfway, and whose PID now belongs to another.
const LEFT_OVER_MS = 2 * 60 * 1000;
const POLL_MS = 50;

const isRunning = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return errorCode(e) === "EPERM"; // someone else's
  }
};

// What the lock holds: the PID of the program starting a bot.
const MINE = String(process.pid);

// The lock's text, or null when there's no lock.
function lockText(path: string) {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if (errorCode(e) === "ENOENT") return null;
    throw e;
  }
}

// Whether the lock was left by a program that has gone, read as it is now. null when it's gone.
function leftOver(path: string) {
  try {
    const [text, { mtimeMs }] = [readFileSync(path, "utf8"), statSync(path)];
    const pid = Number(text);
    const tooOld = Date.now() - mtimeMs > LEFT_OVER_MS;
    return { text, gone: tooOld || (Number.isInteger(pid) && pid > 0 && !isRunning(pid)) };
  } catch (e) {
    if (errorCode(e) === "ENOENT") return null;
    throw e;
  }
}

// Takes the lock if no other start holds it. A left-over lock is removed only while it still
// holds what was read, so two programs that find it don't both take it, nearly always.
function takeLock(path: string) {
  for (let tries = 0; tries < 2; tries++) {
    try {
      writeFileSync(path, MINE, { flag: "wx" });
      return true;
    } catch (e) {
      if (errorCode(e) !== "EEXIST") throw e;
    }
    const found = leftOver(path);
    if (found && !found.gone) return false;
    if (found && leftOver(path)?.text === found.text) rmSync(path, { force: true });
  }
  return false;
}

/**
 * Runs act while no other start of a bot goes on, in this program or another, so two can't start
 * the same bot, make two Bots sessions, or save the runs over each other. The lock is a file
 * beside the runs that holds the PID of the program starting a bot. A lock whose program has gone,
 * or that is older than two minutes, is taken over, and a start removes the lock only while it's
 * still its own.
 * @param home the person's home folder.
 * @param waitMs how long to wait for another start to finish, in milliseconds, from now, so a
 * start in this program that goes on meanwhile counts. 0 tries once.
 * @param act what to do while no other start goes on.
 * @param stop once it's aborted, a start that hasn't begun stops waiting, and doesn't begin.
 * @returns what act resolves with, or null when another start went on for longer than waitMs, or
 * stop was aborted first.
 * @throws what act throws, or an error from the file system when the lock can't be written. One
 * from removing it after act is left out, so it can't hide what act did.
 */
export function oneStartAtATime<T>(
  home: string,
  waitMs: number,
  act: () => Promise<T>,
  stop?: AbortSignal,
): Promise<T | null> {
  const path = lockPath(home);
  const until = Date.now() + waitMs;
  const here = turns.get(path) ?? { turn: Promise.resolve(), starting: false };
  turns.set(path, here);
  if (here.starting && waitMs === 0) return Promise.resolve(null);
  const mine = here.turn.then(() => startHere(path, here, { until, stop }, act));
  here.turn = mine.catch(() => {});
  return mine;
}

// Starts in this program take turns, so only one at a time takes the lock, and the others wait
// for it without looking at the file again and again. By the lock's path.
type Turns = { turn: Promise<unknown>; starting: boolean };
const turns = new Map<string, Turns>();

// until: when to stop waiting for another start, in milliseconds since 1970. The lock is tried
// once even when that has passed. stop: once it's aborted, the start gives up.
type Wait = Readonly<{ until: number; stop: AbortSignal | undefined }>;

async function startHere<T>(
  path: string,
  here: Turns,
  { until, stop }: Wait,
  act: () => Promise<T>,
) {
  mkdirSync(dirname(path), { recursive: true });
  if (stop?.aborted) return null;
  while (!takeLock(path)) {
    if (Date.now() >= until || stop?.aborted) return null;
    await Bun.sleep(POLL_MS);
  }
  here.starting = true;
  try {
    return await act();
  } finally {
    here.starting = false;
    release(path);
  }
}

// Another program takes over a lock that's held too long, and then it's that program's. What the
// start did matters more than the lock, so a lock that can't be read or removed stays, and the
// next start that finds it says why it can't take it.
function release(path: string) {
  try {
    if (lockText(path) === MINE) rmSync(path, { force: true });
  } catch {
    // left as it is
  }
}
