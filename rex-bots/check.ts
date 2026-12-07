// Reads the bots, and starts one that's due.

import { z } from "zod";
import { type ClaudeState, readTabs, type Tab } from "../shared/claude/tabs.ts";
import { explain, Failure, giveUpAfter, NoAnswer, type Run, readJson } from "../shared/program.ts";
import { rexTooOld, rexWith } from "../shared/rex/command.ts";
import type { Bot, BotFile } from "./bot.ts";
import { findBotsSession, type Launcher, startBot } from "./claude.ts";
import {
  forgetOpening,
  noteOpening,
  type Opening,
  oneStartAtATime,
  readBots,
  readOpening,
  readRuns,
  saveRuns,
} from "./files.ts";
import {
  dueBot,
  forgetShown,
  isShown,
  justStarted,
  type Runs,
  recordError,
  recordRun,
  trackRuns,
} from "./schedule.ts";

// How to reach Rex and Claude, the home folder the bots and their runs are in, and the clock.
export type Computer = Launcher & Readonly<{ home: string; now: () => Date }>;

// "open" when a Rex app is there to show a bot, "closed" when none is, and "stopped" when Rex's
// server isn't running.
export type RexState = "open" | "closed" | "stopped";

// activity: what Claude said in each bot's tabs before any bot started.
// failed: whether this check tried to start a bot and couldn't.
// unshown: why it couldn't, when you haven't been shown that reason, or null.
export type Checked = Readonly<{
  at: Date;
  files: readonly BotFile[];
  runs: Runs;
  rex: RexState;
  activity: Activity;
  failed: boolean;
  unshown: string | null;
}>;

/**
 * Starts a bot that's due.
 * @param computer where the bots are, and how to reach Rex and Claude.
 * @param shows whether this program shows you why a bot didn't start, as the list does. The
 * background program doesn't, so it opens the list for a reason you haven't been shown.
 * @returns what the check found.
 */
export const checkBots = (computer: Computer, shows = true) => check(computer, null, shows);

// Starts the bot in this file now, whatever its schedule, because the person asked. The list
// and rex-bots run each show why it didn't start.
export const runBot = (computer: Computer, file: string) => check(computer, file, true);

// How long a start that's asked for, or opening the list, waits for another start to finish.
// Rex gives the palette's Run a Bot… 30 seconds in all.
export const ASKED_WAIT_MS = 10_000;

/**
 * How long each rex call a start makes has, in milliseconds. Rex answers at once when it's well,
 * so one that takes longer has hung, and giving up on it lets a start end, and the next one go.
 */
export const REX_ANSWER_MS = 10_000;

// The list, the background program and rex-bots run each start bots, so each start waits for
// any other, and then sees the tab and the runs it left, and asks how Rex is, which may have
// changed meanwhile. A check that's due finds nothing to start while another start goes on, and
// starts it at its next check.
async function check(given: Computer, asked: string | null, shows: boolean): Promise<Checked> {
  const computer = { ...given, run: giveUpAfter(REX_ANSWER_MS, given.run) };
  const wait = asked ? ASKED_WAIT_MS : 0;
  const started = await oneStartAtATime(computer.home, wait, async () =>
    start(computer, await rexState(computer.run), { asked, shows }),
  );
  if (started) return started;
  if (asked) throw new Failure("Another bot is still starting. Try again in a moment.");
  const rex = await rexState(computer.run);
  const { now, files, tracked, activity } = await look(computer, rex);
  return { at: now, files, runs: tracked, rex, activity, failed: false, unshown: null };
}

// The bots, their runs, and the Bots session with its tabs and what Claude says in them. When
// Rex doesn't answer, run throws NoAnswer, so a start starts nothing, and keeps the note of one
// that stopped halfway, rather than take Rex's silence for no session, no tabs or an idle Claude.
async function look({ run, home, now }: Computer, rex: RexState) {
  const session = rex === "stopped" ? null : await findBotsSession(run);
  const tabs = session ? await botTabs(run, session, readBots(home)) : [];
  const files = readBots(home);
  const at = now();
  const tracked = trackRuns(files, readRuns(home), at);
  return { session, tabs, activity: activityOf(tabs), now: at, files, tracked };
}
type Looked = Awaited<ReturnType<typeof look>>;

// The run is saved once the bot's tab is open, so a start that's stopped halfway before the tab
// opens isn't counted, as when Rex's palette stops rex-bots run after 30 seconds. One stopped
// after it opened, or whose tab Rex opened after rex gave up on it, is counted by the next start.
// Nothing else starts a bot meanwhile. asked: the file of the bot the person asked to start, or
// null. shows: as for checkBots.
async function start(
  computer: Computer,
  rex: RexState,
  { asked, shows }: Readonly<{ asked: string | null; shows: boolean }>,
): Promise<Checked> {
  const looked = await look(computer, rex);
  const tracked = countLeftOpening(computer.home, rex, looked);
  const picked = pick(looked, tracked, rex, asked);
  const seen = { at: looked.now, files: looked.files, rex, activity: looked.activity };
  if (picked === null || picked instanceof Failure) {
    saveRuns(computer.home, tracked);
    if (picked) throw picked; // once the runs, such as a new bot's, are saved
    return { ...seen, runs: tracked, failed: false, unshown: null };
  }
  const started = await startPicked(computer, looked, tracked, picked, { asked, shows });
  return { ...seen, ...started };
}

// The bot to start: the one asked for, or a Failure that says why it won't, or else the next
// one that's due while a Rex app is open to show it, or null.
function pick(
  { files, activity, now }: Looked,
  tracked: Runs,
  rex: RexState,
  asked: string | null,
) {
  const starting = files.flatMap((file) =>
    file.ok && justStarted(tracked[file.file], now) ? [file.bot.name] : [],
  );
  const busy = [...activity.keys(), ...starting];
  if (asked) return askedBot(files, { busy, starting }, asked, rex);
  return rex === "open" ? dueBot(files, tracked, busy, now) : null;
}

// Opens the picked bot's tab and records its run, with why it didn't start when it didn't.
async function startPicked(
  computer: Computer,
  { session, tabs, now }: Looked,
  tracked: Runs,
  picked: Readonly<{ file: string; bot: Bot }>,
  { asked, shows }: Readonly<{ asked: string | null; shows: boolean }>,
) {
  const { home } = computer;
  const runs = recordRun(tracked, picked.file, now);
  noteOpening(home, { file: picked.file, at: now.toISOString(), tabs: idsOf(tabs, picked) });
  const saveRun = (kept: Runs) => {
    saveRuns(home, kept);
    forgetOpening(home); // as the run is saved
  };
  // When Rex doesn't answer, the runs are saved as they were, so a new bot's first-seen time is
  // kept, and the note stays for the next start to count this one's run if its tab is there.
  const keepTracked = (e: unknown): never => {
    saveRuns(home, tracked);
    throw e;
  };
  // Once the bot has started, the reason its last start failed for has gone, so you're shown it
  // again if it comes back, even while another bot that hasn't run since still has it.
  const started = forgetShown(runs, tracked[picked.file]?.error ?? null);
  const where = { session, asked: Boolean(asked) };
  const error = await open(computer, picked.bot, where, () => saveRun(started)).catch(keepTracked);
  if (!error) return { runs: started, failed: false, unshown: null };
  const shown = shows || isShown(tracked, error);
  const saved = recordError(runs, picked.file, error, shown);
  saveRun(saved);
  return { runs: saved, failed: true, unshown: shown ? null : error };
}

// The IDs of the tabs a bot has in the Bots session.
const idsOf = (tabs: readonly Tab[], { bot }: Readonly<{ bot: Bot }>) =>
  tabs.filter(({ label }) => label === bot.name).map(({ id }) => id);

// The runs, counting the run of a start that stopped halfway, as when its program was killed,
// once the bot's tab it was opening is there, so the bot doesn't start twice. Its tabs can't be
// seen while Rex's server is stopped, so it's left for a later start.
function countLeftOpening(home: string, rex: RexState, { files, tabs, tracked }: Looked) {
  const left = rex === "stopped" ? null : readOpening(home);
  if (!left) return tracked;
  const runs = countOpened(tracked, left, files, tabs);
  saveRuns(home, runs);
  forgetOpening(home);
  return runs;
}

// A run saved since the start that stopped halfway is newer, and stays.
function countOpened(runs: Runs, left: Opening, files: readonly BotFile[], tabs: readonly Tab[]) {
  const found = files.find(({ file }) => file === left.file);
  if (!found?.ok) return runs;
  const opened = idsOf(tabs, found).some((id) => !left.tabs.includes(id));
  const lastRun = runs[left.file]?.lastRun;
  const newer = lastRun ? new Date(lastRun).getTime() >= new Date(left.at).getTime() : false;
  return opened && !newer ? recordRun(runs, left.file, new Date(left.at)) : runs;
}

// busy: the names of bots whose last run hasn't finished, or has only just started.
// starting: the names of bots that have only just started.
type Busy = Readonly<{ busy: readonly string[]; starting: readonly string[] }>;

// Like a scheduled run, one that's asked for waits for the bot's last run, and isn't counted as
// a run while Rex can't be reached. The file may have gone or have a mistake since the list or
// the palette listed the bots. asked is only ever compared with the names of the bots' files, so
// it can't lead anywhere else. Gives the bot to start, or a Failure that says why it won't.
function askedBot(
  files: readonly BotFile[],
  { busy, starting }: Busy,
  asked: string,
  rex: RexState,
) {
  const found = files.find(({ file }) => file === asked);
  if (!found) return new Failure(`There's no bot in ${asked}.`);
  if (!found.ok) return new Failure(`${asked} has a mistake: ${found.error}`);
  const { name } = found.bot;
  if (rex === "stopped") return new Failure(`Rex can't be reached, so ${name} didn't start.`);
  if (starting.includes(name)) return new Failure(`${name} started less than a minute ago.`);
  if (!busy.includes(name)) return found;
  return new Failure(`${name}'s last run is still working or waiting for you.`);
}

// Why the bot in this file didn't start, in the words the list uses, or null when it did.
export function whyNotStarted({ runs }: Checked, { file, ...parsed }: BotFile) {
  const error = runs[file]?.error;
  if (!error) return null;
  return `${parsed.ok ? parsed.bot.name : file} didn't start. ${error}`;
}

const Client = z.object({
  connection_state: z.string().nullish(),
  info: z.object({ kind: z.string().nullish() }).nullish(),
});
const Clients = z.object({ clients: z.array(Client) });

// What rex exits with when its server can't be reached, and when rex itself isn't there.
const NO_SERVER = [4, 127];

// Rex's server keeps running after the app quits, when nobody's there to see a bot. Asking
// never starts the server, so the background program can tell when to end.
async function rexState(run: Run): Promise<RexState> {
  const { code, stdout } = await run(["rex", "--autostart=false", "client", "ls", "--json"]);
  if (NO_SERVER.includes(code)) return "stopped";
  const clients = readJson(Clients, stdout)?.clients ?? [];
  const appOpen = clients.some(
    ({ info, connection_state }) => info?.kind === "app" && connection_state === "connected",
  );
  return appOpen ? "open" : "closed";
}

// What Claude says in a bot's tabs, by the bot's name, while it's working or waiting for the
// person. A bot is busy while it has either, and waiting wins, because it needs the person. A
// Map, because a bot's name is the person's text, and in a plain object a name such as
// "constructor" would find what every object has.
export type Doing = "working" | "blocked";
export type Activity = ReadonlyMap<string, Doing>;

function activityOf(tabs: readonly Tab[]): Activity {
  const activity = new Map<string, Doing>();
  for (const { label, claude } of tabs) {
    if (claude === "blocked" || (claude === "working" && !activity.has(label)))
      activity.set(label, claude);
  }
  return activity;
}

// The Bots session's tabs, with what Claude says in each of the bots'.
function botTabs(run: Run, session: string, files: readonly BotFile[]) {
  const names = files.flatMap((file) => (file.ok ? [file.bot.name] : []));
  return readTabs(run, (label) => names.includes(label), session);
}

// What Claude says in each bot's tabs, and nothing while there's no Bots session.
export async function readActivity(run: Run, files: readonly BotFile[]): Promise<Activity> {
  const session = await findBotsSession(run);
  return session ? activityOf(await botTabs(run, session, files)) : new Map();
}

// Claude says it's idle while it waits for your next message, and also before it starts on its
// prompt, so an idle tab may be in use or a run that has only just started. Only done and error
// say Claude has finished.
const FINISHED: readonly (ClaudeState | null)[] = ["done", "error"];

// The IDs of a bot's tabs where Claude has finished, apart from the one its new run opened and
// the one you last looked at in the Bots session, which you may be reading.
const finishedTabs = (tabs: readonly Tab[], name: string, keep: readonly (string | null)[]) =>
  tabs
    .filter(({ id, label }) => label === name && !keep.includes(id))
    .filter(({ claude }) => FINISHED.includes(claude))
    .map(({ id }) => id);

const ActiveTab = z.object({ active_window_id: z.string().nullish() });

// The session's active tab, which Rex shows when you go to the session, or null.
async function activeTab(run: Run, session: string) {
  const { stdout } = await run(["rex", "window", "ls", "-s", session, "--json"]);
  return readJson(ActiveTab, stdout)?.active_window_id ?? null;
}

// Each run opens a tab, so they'd pile up. The tabs are read once the new one is open, so one
// you've gone back to meanwhile stays. Rex closes none of the tabs it's given when one has gone,
// so each is closed on its own. The run has started whatever happens here.
async function closeFinished(run: Run, session: string, name: string, opened: string) {
  const close = (id: string) => rexWith(run)("window", "close", "-s", session, id).catch(() => {});
  const tabs = await readTabs(run, (label) => label === name, session).catch(() => []);
  const active = await activeTab(run, session).catch(() => null);
  await Promise.all(finishedTabs(tabs, name, [opened, active]).map(close));
}

// Opens the bot's tab, and closes its finished ones. session: the Bots session, or null.
// asked: whether the user started the bot. saveRun: saves the run, once the tab is open. Gives
// why the bot didn't start, or null. Rex is asked about its server first, at every start, since
// a server too old for --env would start Claude without its PATH, and Rex may have restarted.
// Rex may still open the tab after rex gives up on it, so then it throws NoAnswer and records
// nothing, and the start's note stays, for the next start to count the run if the tab is there.
// Before Rex is asked to open the tab, the bot can't have started, and NoAnswer says so.
async function open(
  computer: Computer,
  bot: Bot,
  { session, asked }: Readonly<{ session: string | null; asked: boolean }>,
  saveRun: () => void,
) {
  let opening = false;
  try {
    const tooOld = await rexTooOld(computer.run);
    if (tooOld) return tooOld;
    opening = true;
    const opened = await startBot(computer, bot, session, asked);
    saveRun();
    if (session && opened) await closeFinished(computer.run, session, bot.name, opened);
    return null;
  } catch (e) {
    if (!(e instanceof NoAnswer)) return explain(e);
    const started = opening ? "may not have started" : "didn't start";
    throw new NoAnswer(`Rex didn't answer in time, so ${bot.name} ${started}.`);
  }
}
