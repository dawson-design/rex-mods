// Reads the bots, and starts one that's due.

import { statSync } from "node:fs";
import { z } from "zod";
import { type AgentState, readTabs, type Tab } from "../shared/agents/tabs.ts";
import { explain, Failure, giveUpAfter, NoAnswer, type Run, readJson } from "../shared/program.ts";
import { rexTooOld, rexWith } from "../shared/rex/command.ts";
import { continueBot, findBotsSession, type Launcher, startBot } from "./agent.ts";
import type { Bot, BotFile } from "./bot.ts";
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
  keepOpenTabs,
  type Runs,
  recordError,
  recordRun,
  recordTab,
  trackRuns,
} from "./schedule.ts";

// How to reach Rex and Claude, the home folder the bots and their runs are in, and the clock.
export type Computer = Launcher & Readonly<{ home: string; now: () => Date }>;

// "open" when a Rex app is there to show a bot, "closed" when none is, and "stopped" when Rex's
// server isn't running.
export type RexState = "open" | "closed" | "stopped";

// activity: what Claude said in the tabs each bot's runs opened, before any bot started.
// held: the files of the bots that keep one tab and wait for it, as it's in use.
// failed: whether this check tried to start a bot and couldn't.
// unshown: why it couldn't, when you haven't been shown that reason, or null.
export type Checked = Readonly<{
  at: Date;
  files: readonly BotFile[];
  runs: Runs;
  rex: RexState;
  activity: Activity;
  held: readonly string[];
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
  const { now, files, tracked, activity, held } = await look(computer, rex);
  return { at: now, files, runs: tracked, rex, activity, held, failed: false, unshown: null };
}

// The bots, their runs, and the Bots session with its tabs, and what Claude says in those the
// bots' runs opened. When Rex doesn't answer, run throws NoAnswer, so a start starts nothing,
// and keeps the note of one that stopped halfway, rather than take Rex's silence for no
// session, no tabs or an idle Claude.
async function look({ run, home, now }: Computer, rex: RexState) {
  const saved = readRuns(home);
  const session = rex === "stopped" ? null : await findBotsSession(run);
  const tabs = session ? await botTabs(run, session, saved) : [];
  const files = readBots(home);
  const at = now();
  const tracked = trackRuns(files, saved, at);
  const held = heldBots(files, tabs, tracked);
  return { session, tabs, activity: activityOf(tabs, tracked), held, now: at, files, tracked };
}

// The tab a bot that keeps one runs in: the newest of its runs' tabs that's still open, or null.
function ownTab(tabs: readonly Tab[], runs: Runs, file: string) {
  const own = [...(runs[file]?.tabs ?? [])].reverse();
  return own.map((id) => tabs.find((tab) => tab.id === id)).find((tab) => tab) ?? null;
}

// The tab a bot that keeps one continues in: its own, unless another agent reports in it, as
// when the bot's file chose another agent since the tab opened. Then the bot opens a new tab with
// its agent, and the old one is closed with its earlier tabs once that agent has finished. An
// agent says nothing as it starts, so a tab where nothing reports is still the bot's.
function sameTab(
  tabs: readonly Tab[],
  runs: Runs,
  { file, bot }: Readonly<{ file: string; bot: Bot }>,
) {
  const tab = ownTab(tabs, runs, file);
  const otherAgent = tab?.app != null && tab.app !== bot.agent.app;
  return otherAgent ? null : tab;
}

// The files of the bots that keep one tab, whose tab is open and where the agent hasn't said it
// has finished. An agent is idle while you may be typing to it, and says nothing as it starts.
function heldBots(files: readonly BotFile[], tabs: readonly Tab[], runs: Runs) {
  return files.flatMap((found) => {
    if (!found.ok || found.bot.tab !== "same") return [];
    const tab = sameTab(tabs, runs, found);
    return tab && !FINISHED.includes(tab.agent) ? [found.file] : [];
  });
}

// The tab a run of this bot continues in, or null when it opens a new one: the bot's own, once
// its agent there has finished, when the bot keeps one tab.
function tabToContinue(found: Readonly<{ file: string; bot: Bot }>, looked: Looked) {
  if (found.bot.tab !== "same") return null;
  const tab = sameTab(looked.tabs, looked.tracked, found);
  return tab?.block && FINISHED.includes(tab.agent) ? { id: tab.id, block: tab.block } : null;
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
  const { activity, held } = looked;
  const seen = { at: looked.now, files: looked.files, rex, activity, held };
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
function pick({ files, now, held }: Looked, tracked: Runs, rex: RexState, asked: string | null) {
  if (asked) return askedBot(files, tracked, { asked, held }, rex, now);
  return rex === "open" ? dueBot(files, tracked, now, held) : null;
}

// Opens the picked bot's tab and records its run, with why it didn't start when it didn't.
async function startPicked(
  computer: Computer,
  looked: Looked,
  tracked: Runs,
  picked: Readonly<{ file: string; bot: Bot }>,
  { asked, shows }: Readonly<{ asked: string | null; shows: boolean }>,
) {
  const { session, tabs, now } = looked;
  const { home } = computer;
  const runs = recordRun(tracked, picked.file, now);
  noteOpening(home, { file: picked.file, at: now.toISOString(), tabs: idsOf(tabs, picked) });
  const saveRun = (kept: Runs) => {
    saveRuns(home, kept);
    forgetOpening(home); // as the run is saved
    return kept;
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
  const where = { session, asked: Boolean(asked), reuse: tabToContinue(picked, looked) };
  const opened = (tab: string | null) =>
    saveRun(tab ? recordTab(started, picked.file, tab) : started);
  const result = await open(computer, picked, where, opened).catch(keepTracked);
  if (typeof result !== "string") return { runs: result.runs, failed: false, unshown: null };
  const error = result;
  const shown = shows || isShown(tracked, error);
  const saved = recordError(runs, picked.file, error, shown);
  saveRun(saved);
  return { runs: saved, failed: true, unshown: shown ? null : error };
}

// The IDs of the tabs in the Bots session with the bot's name. Only a start that stopped
// halfway looks for a tab by name, as its run's tab ID was never saved.
const idsOf = (tabs: readonly Tab[], { bot }: Readonly<{ bot: Bot }>) =>
  tabs.filter(({ label }) => label === bot.name).map(({ id }) => id);

// The runs, counting the run of a start that stopped halfway, as when its program was killed,
// once the bot's tab it was opening is there, so the bot doesn't start twice. That tab is then
// the bot's, as if the start had saved it. Its tabs can't be seen while Rex's server is stopped,
// so it's left for a later start.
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
  const opened = idsOf(tabs, found).find((id) => !left.tabs.includes(id));
  const lastRun = runs[left.file]?.lastRun;
  const newer = lastRun ? new Date(lastRun).getTime() >= new Date(left.at).getTime() : false;
  if (!opened || newer) return runs;
  return recordTab(recordRun(runs, left.file, new Date(left.at)), left.file, opened);
}

// Like a scheduled run, one that's asked for opens its own tab whatever the bot's earlier runs
// are doing, or waits for the bot's one tab when it keeps one, and isn't counted as a run while Rex can't be reached. The file may have gone or
// have a mistake since the list or the palette listed the bots. asked is only ever compared with
// the names of the bots' files, so it can't lead anywhere else. Gives the bot to start, or a
// Failure that says why it won't.
function askedBot(
  files: readonly BotFile[],
  runs: Runs,
  { asked, held }: Readonly<{ asked: string; held: readonly string[] }>,
  rex: RexState,
  now: Date,
) {
  const found = files.find(({ file }) => file === asked);
  if (!found) return new Failure(`There's no bot in ${asked}.`);
  if (!found.ok) return new Failure(`${asked} has a mistake: ${found.error}`);
  const { name, agent } = found.bot;
  if (rex === "stopped") return new Failure(`Rex can't be reached, so ${name} didn't start.`);
  if (justStarted(runs[asked], now)) return new Failure(`${name} started less than a minute ago.`);
  if (!held.includes(asked)) return found;
  return new Failure(
    `${name}'s tab is still in use, so it runs when ${agent.name} there finishes.`,
  );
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

// What Claude says in the tabs a bot's runs opened, by the bot's file, while it's working or
// waiting for the person in any of them. Waiting wins, because it needs the person. A Map,
// because a file's name is the person's text, and in a plain object a name such as
// "constructor" would find what every object has.
export type Doing = "working" | "blocked";
export type Activity = ReadonlyMap<string, Doing>;

function activityOf(tabs: readonly Tab[], runs: Runs): Activity {
  const activity = new Map<string, Doing>();
  for (const [file, { tabs: own }] of Object.entries(runs)) {
    const states = tabs.filter(({ id }) => own.includes(id)).map(({ agent }) => agent);
    if (states.includes("blocked")) activity.set(file, "blocked");
    else if (states.includes("working")) activity.set(file, "working");
  }
  return activity;
}

// The Bots session's tabs, with what Claude says in each one the bots' runs opened.
function botTabs(run: Run, session: string, runs: Runs) {
  const own = new Set(Object.values(runs).flatMap(({ tabs }) => tabs));
  return readTabs(run, ({ id }) => own.has(id), session);
}

// What Claude says in the tabs each bot's runs opened, and nothing while there's no Bots
// session. The runs are read as saved, as another program may have started a bot since.
export async function readActivity(run: Run, home: string): Promise<Activity> {
  const session = await findBotsSession(run);
  if (!session) return new Map();
  const runs = readRuns(home);
  return activityOf(await botTabs(run, session, runs), runs);
}

// Claude says it's idle while it waits for your next message, and also before it starts on its
// prompt, so an idle tab may be in use or a run that has only just started. Only done and error
// say Claude has finished.
const FINISHED: readonly (AgentState | null)[] = ["done", "error"];

// The IDs of the tabs the bot's runs opened where Claude has finished, apart from the one its
// new run opened and the one you last looked at in the Bots session, which you may be reading.
const finishedTabs = (
  tabs: readonly Tab[],
  own: readonly string[],
  keep: readonly (string | null)[],
) =>
  tabs
    .filter(({ id }) => own.includes(id) && !keep.includes(id))
    .filter(({ agent }) => FINISHED.includes(agent))
    .map(({ id }) => id);

const ActiveTab = z.object({ active_window_id: z.string().nullish() });

// The session's active tab, which Rex shows when you go to the session, or null.
async function activeTab(run: Run, session: string) {
  const { stdout } = await run(["rex", "window", "ls", "-s", session, "--json"]);
  return readJson(ActiveTab, stdout)?.active_window_id ?? null;
}

// Each run opens a tab, so they'd pile up. The tabs are read once the new one is open, so one
// you've gone back to meanwhile stays. Rex closes none of the tabs it's given when one has gone,
// so each is closed on its own. The bot forgets its tabs that have closed, by you or here. The
// run has started whatever happens here, so when Rex can't be read, the runs stay as they are.
async function closeFinished(
  { run, home }: Computer,
  { session, file, opened }: Readonly<{ session: string; file: string; opened: string }>,
  runs: Runs,
) {
  const own = runs[file]?.tabs ?? [];
  const close = (id: string) =>
    rexWith(run)("window", "close", "-s", session, id).then(
      () => id,
      () => null,
    );
  const tabs = await readTabs(run, ({ id }) => own.includes(id), session).catch(() => null);
  if (!tabs) return runs;
  const active = await activeTab(run, session).catch(() => null);
  const closed = await Promise.all(finishedTabs(tabs, own, [opened, active]).map(close));
  const open = tabs.map(({ id }) => id).filter((id) => !closed.includes(id));
  const kept = keepOpenTabs(runs, file, open);
  saveRuns(home, kept);
  return kept;
}

// Rex starts a tab whose folder isn't there in the home folder instead, where the bot would run
// with the wrong project's settings, so the bot doesn't start.
const isFolder = (path: string) =>
  statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

// session: the Bots session, or null. asked: whether the user started the bot. reuse: the bot's
// own tab and the block Claude is in there, when the run continues in it, or null.
type Where = Readonly<{
  session: string | null;
  asked: boolean;
  reuse: Readonly<{ id: string; block: string }> | null;
}>;

// Starts the run, in the bot's own tab or a new one. Gives the ID of the tab it runs in, or null
// when Rex doesn't say.
// A prompt sent to a tab that Rex didn't answer about in time may still arrive. It counts as sent,
// as nothing could find out later whether it did, and sending it again would run it twice.
async function startRun(computer: Computer, bot: Bot, { session, asked, reuse }: Where) {
  if (!session || !reuse) return startBot(computer, bot, session, asked);
  await continueBot(computer, bot, { session, block: reuse.block }, asked).catch((e) => {
    if (!(e instanceof NoAnswer)) throw e;
  });
  return reuse.id;
}

// Opens the bot's tab, or continues in its own one, and closes its finished ones. where: as Where
// says. saveRun: saves the run with the tab it runs in, once the run has started, and gives the
// runs it saved. Gives why the bot didn't start, or the runs. Rex is asked about its server
// first, at every start, since a server too old for --env would start Claude without its PATH,
// and Rex may have restarted. Rex may still open the tab after rex gives up on it, so then it
// throws NoAnswer and records nothing, and the start's note stays, for the next start to count
// the run if the tab is there. Before Rex is asked to open the tab, the bot can't have started,
// and NoAnswer says so.
async function open(
  computer: Computer,
  { file, bot }: Readonly<{ file: string; bot: Bot }>,
  where: Where,
  saveRun: (tab: string | null) => Runs,
): Promise<string | Readonly<{ runs: Runs }>> {
  let opening = false;
  try {
    if (!isFolder(bot.folder)) return `Its folder, ${bot.folder}, isn't there.`;
    const tooOld = await rexTooOld(computer.run);
    if (tooOld) return tooOld;
    opening = true;
    const opened = await startRun(computer, bot, where);
    const runs = saveRun(opened);
    const { session } = where;
    if (!session || !opened) return { runs };
    const tidy = closeFinished(computer, { session, file, opened }, runs).catch(() => runs);
    return { runs: await tidy };
  } catch (e) {
    if (!(e instanceof NoAnswer)) return explain(e);
    const started = opening ? "may not have started" : "didn't start";
    throw new NoAnswer(`Rex didn't answer in time, so ${bot.name} ${started}.`);
  }
}
