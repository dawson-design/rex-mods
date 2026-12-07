// Which bot starts when. Nothing here reads the clock, a file or Rex.

import { z } from "zod";
import type { BotFile } from "./bot.ts";

// since: when the bot last started, or when this schedule was first seen.
// lastRun: when the bot last started, or null.
// error: why the bot's last start failed, or null. A file from before this was kept has none.
// shown: whether you've been shown why, in the list or by rex-bots run, so the background program
// doesn't open the list for it again. A file from before this was kept has none.
// tabs: the IDs of the Rex tabs the bot's runs opened that are still open, oldest first. Only
// these are the bot's: rex-bots reads and closes no other tab. A file from before this was kept
// has none, so tabs opened before are left as they are.
// A field this version doesn't know is kept, so a list left open from it doesn't drop what a newer
// version saved, as the runs are saved again at each check.
const Run = z
  .object({
    schedule: z.string(),
    since: z.iso.datetime(),
    lastRun: z.iso.datetime().nullable(),
    error: z.string().nullable().default(null),
    shown: z.boolean().default(false),
    tabs: z.array(z.string()).readonly().default([]),
  })
  .loose()
  .readonly();
type Run = z.infer<typeof Run>;

// By the name of the bot's file.
export const Runs = z.record(z.string(), Run).readonly();
export type Runs = z.infer<typeof Runs>;

// null when the schedule never happens. Throws when it can't be read.
export const nextRun = (schedule: string, after: Date) => Bun.cron.parse(schedule, after);

// New bots and edited schedules start waiting from now. Removed bots are forgotten.
export function trackRuns(files: readonly BotFile[], runs: Runs, now: Date): Runs {
  const tracked = files.map((file) => [file.file, trackRun(file, runs[file.file], now)] as const);
  return Object.fromEntries(tracked.flatMap(([file, run]) => (run ? [[file, run]] : [])));
}

// A file with a mistake keeps its run, so that fixing it doesn't skip one.
function trackRun(file: BotFile, run: Run | undefined, now: Date): Run | undefined {
  if (!file.ok || run?.schedule === file.bot.schedule) return run;
  const { schedule } = file.bot;
  const since = now.toISOString();
  if (run) return { ...run, schedule, since };
  return { schedule, since, lastRun: null, error: null, shown: false, tabs: [] };
}

// The bot in this file started now, so it waits for its next time, and any reason it didn't
// start last time goes. Runs without the file are given back as they are.
export function recordRun(runs: Runs, file: string, now: Date): Runs {
  const run = runs[file];
  if (!run) return runs;
  const at = now.toISOString();
  return { ...runs, [file]: { ...run, since: at, lastRun: at, error: null, shown: false } };
}

/**
 * Records a tab the bot in this file opened, so it's the bot's to read and close.
 * @param runs the runs.
 * @param file the bot's file.
 * @param tab the tab's ID.
 * @returns the runs, with the tab last among the bot's. Runs without the file are given back.
 */
export function recordTab(runs: Runs, file: string, tab: string): Runs {
  const run = runs[file];
  if (!run || run.tabs.includes(tab)) return runs;
  return { ...runs, [file]: { ...run, tabs: [...run.tabs, tab] } };
}

/**
 * Keeps only those of the bot's tabs that are still open.
 * @param runs the runs.
 * @param file the bot's file.
 * @param open the IDs of the tabs that are open.
 * @returns the runs, without the bot's tabs that have closed.
 */
export function keepOpenTabs(runs: Runs, file: string, open: readonly string[]): Runs {
  const run = runs[file];
  if (!run) return runs;
  return { ...runs, [file]: { ...run, tabs: run.tabs.filter((tab) => open.includes(tab)) } };
}

// A bot doesn't start twice within this long, as when Run now is pressed twice.
const STARTING_MS = 60_000;

/**
 * Whether a bot started too recently to start again.
 * @param run the bot's run, if it has one.
 * @param now the time now.
 * @returns true when the bot started less than a minute ago. A start that failed doesn't count.
 */
export function justStarted(run: Run | undefined, now: Date) {
  if (!run?.lastRun || run.error) return false;
  return now.getTime() - new Date(run.lastRun).getTime() < STARTING_MS;
}

// The run stays recorded, so the bot waits for its next time. shown: whether you've been shown
// why.
export function recordError(runs: Runs, file: string, error: string, shown: boolean): Runs {
  const run = runs[file];
  return run ? { ...runs, [file]: { ...run, error, shown } } : runs;
}

/**
 * Whether you've been shown this reason a bot didn't start, for a bot whose last start failed
 * for it.
 * @param runs the runs, before a start that failed for the reason is recorded.
 * @param error the reason.
 * @returns true when a bot's last start failed for the reason, and you were shown it.
 */
export const isShown = (runs: Runs, error: string) =>
  Object.values(runs).some((run) => run.error === error && run.shown);

// Each run whose last start failed for error, marked as shown or not.
function markShown(runs: Runs, error: string, shown: boolean): Runs {
  const marked = Object.entries(runs).map(([file, run]) => [
    file,
    run.error === error ? { ...run, shown } : run,
  ]);
  return Object.fromEntries(marked);
}

/**
 * Records that you've been shown why bots didn't start, as when the list has opened to say so.
 * @param runs the runs.
 * @param error the reason. Each run whose last start failed for it is marked.
 * @returns the runs, with those marked.
 */
export const recordShown = (runs: Runs, error: string) => markShown(runs, error, true);

/**
 * Forgets that you've been shown a reason bots didn't start, once a bot whose last start failed
 * for it has started, so it has gone. Another bot whose last start failed for it, and that hasn't
 * run since, then doesn't keep you from being shown it if it comes back.
 * @param runs the runs.
 * @param error the reason the bot that started last didn't start for, or null when it did.
 * @returns the runs, with no run whose last start failed for it marked as shown.
 */
export const forgetShown = (runs: Runs, error: string | null) =>
  error === null ? runs : markShown(runs, error, false);

// The next bot to start, or null. A bot that has a tab for each run starts whatever its earlier
// runs are doing, unless it started less than a minute ago. held: the files of the bots that keep
// one tab, whose tab is in use, so they wait for it, and run once it's free.
export function dueBot(
  files: readonly BotFile[],
  runs: Runs,
  now: Date,
  held: readonly string[] = [],
) {
  const ready = files.filter((file) => file.ok).filter(({ file }) => !held.includes(file));
  const due = ready.find(
    ({ file, bot }) => !justStarted(runs[file], now) && isDue(bot.schedule, runs[file], now),
  );
  return due ?? null;
}

function isDue(schedule: string, run: Run | undefined, now: Date) {
  const next = run && nextRun(schedule, new Date(run.since));
  return next ? next <= now : false;
}
