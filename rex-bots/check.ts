// Reads the bots, and starts one that's due.

import { z } from "zod";
import { readTabs, type Tab } from "../shared/claude/tabs.ts";
import { explain, Failure, type Run, readJson } from "../shared/program.ts";
import type { Bot, BotFile } from "./bot.ts";
import { findBotsSession, type Launcher, startBot } from "./claude.ts";
import { readBots, readRuns, saveRuns } from "./files.ts";
import { dueBot, type Runs, recordError, recordRun, trackRuns } from "./schedule.ts";

export type Computer = Launcher & Readonly<{ home: string; now: () => Date }>;

// "open" when a Rex app is there to show a bot, "closed" when none is, and "stopped" when Rex's
// server isn't running.
export type RexState = "open" | "closed" | "stopped";

export type Checked = Readonly<{
  at: Date;
  files: readonly BotFile[];
  runs: Runs;
  rex: RexState;
}>;

// Starts a bot that's due.
export const checkBots = (computer: Computer) => check(computer, null);

// Starts the bot in this file now, whatever its schedule, because the person asked.
export const runBot = (computer: Computer, file: string) => check(computer, file);

async function check(computer: Computer, asked: string | null): Promise<Checked> {
  const { run, home } = computer;
  const rex = await rexState(run);
  const session = rex === "stopped" ? null : await findBotsSession(run);
  const busy = session ? await busyBots(run, session, readBots(home)) : [];
  // Nothing waits between reading the runs and saving them, so the list and the background
  // program don't start the same bot. It's saved before the bot starts, so a restart doesn't
  // start it twice.
  const now = computer.now();
  const files = readBots(home);
  const tracked = trackRuns(files, readRuns(home), now);
  const scheduled = () => (rex === "open" ? dueBot(files, tracked, busy, now) : null);
  const due = asked ? askedBot(files, busy, asked) : scheduled();
  const runs = due ? recordRun(tracked, due.file, now) : tracked;
  saveRuns(home, runs);
  const error = due && (await start(computer, due.bot, session));
  return { at: now, files, runs: error ? saveError(home, due.file, error) : runs, rex };
}

// Like a scheduled run, one that's asked for waits for the bot's last run. null when the file
// has gone or has a mistake.
function askedBot(files: readonly BotFile[], busy: readonly string[], asked: string) {
  const found = files.find(({ file }) => file === asked);
  if (!found?.ok) return null;
  if (!busy.includes(found.bot.name)) return found;
  throw new Failure(`${found.bot.name}'s last run is still working or waiting for you.`);
}

// The runs are read again, because another check may have saved them while the bot was starting.
function saveError(home: string, file: string, error: string) {
  const runs = recordError(readRuns(home), file, error);
  saveRuns(home, runs);
  return runs;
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
// person. A bot is busy while it has either, and waiting wins, because it needs the person.
export type Doing = "working" | "blocked";
export type Activity = Readonly<Record<string, Doing>>;

function activityOf(tabs: readonly Tab[]): Activity {
  const activity: Record<string, Doing> = {};
  for (const { label, claude } of tabs) {
    if (claude === "blocked" || (claude === "working" && !activity[label]))
      activity[label] = claude;
  }
  return activity;
}

async function activityIn(run: Run, session: string, files: readonly BotFile[]) {
  const names = files.flatMap((file) => (file.ok ? [file.bot.name] : []));
  return activityOf(await readTabs(run, (label) => names.includes(label), session));
}

// What Claude says in each bot's tabs, and nothing while there's no Bots session.
export async function readActivity(run: Run, files: readonly BotFile[]): Promise<Activity> {
  const session = await findBotsSession(run);
  return session ? activityIn(run, session, files) : {};
}

const busyBots = async (run: Run, session: string, files: readonly BotFile[]) =>
  Object.keys(await activityIn(run, session, files));

async function start(computer: Computer, bot: Bot, session: string | null) {
  try {
    await startBot(computer, bot, session);
    return null;
  } catch (e) {
    return explain(e);
  }
}
