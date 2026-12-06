// Which bot starts when. Nothing here reads the clock, a file or Rex.

import { z } from "zod";
import type { BotFile } from "./bot.ts";

// since: when the bot last started, or when this schedule was first seen.
// lastRun: when the bot last started, or null.
// error: why the bot's last start failed, or null. A file from before this was kept has none.
const Run = z
  .object({
    schedule: z.string(),
    since: z.iso.datetime(),
    lastRun: z.iso.datetime().nullable(),
    error: z.string().nullable().default(null),
  })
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
  const kept = { lastRun: run?.lastRun ?? null, error: run?.error ?? null };
  return { schedule, since: now.toISOString(), ...kept };
}

// The bot in this file started now, so it waits for its next time, and any reason it didn't
// start last time goes. Runs without the file are given back as they are.
export function recordRun(runs: Runs, file: string, now: Date): Runs {
  const run = runs[file];
  if (!run) return runs;
  const at = now.toISOString();
  return { ...runs, [file]: { ...run, since: at, lastRun: at, error: null } };
}

// Claude takes a while to start, and until it starts on the prompt its tab doesn't say it's
// busy, so a bot that started less than this long ago counts as busy.
const STARTING_MS = 60_000;

/**
 * Whether a bot started too recently for its tab to say if it's still running.
 * @param run the bot's run, if it has one.
 * @param now the time now.
 * @returns true when the bot started less than a minute ago. A start that failed doesn't count.
 */
export function justStarted(run: Run | undefined, now: Date) {
  if (!run?.lastRun || run.error) return false;
  return now.getTime() - new Date(run.lastRun).getTime() < STARTING_MS;
}

// The run stays recorded, so the bot waits for its next time.
export function recordError(runs: Runs, file: string, error: string): Runs {
  const run = runs[file];
  return run ? { ...runs, [file]: { ...run, error } } : runs;
}

// The next bot to start, or null. busy: the names of bots whose last run hasn't finished, or
// has only just started.
export function dueBot(files: readonly BotFile[], runs: Runs, busy: readonly string[], now: Date) {
  const ready = files.filter((file) => file.ok);
  const due = ready.find(
    ({ file, bot }) => !busy.includes(bot.name) && isDue(bot.schedule, runs[file], now),
  );
  return due ?? null;
}

function isDue(schedule: string, run: Run | undefined, now: Date) {
  const next = run && nextRun(schedule, new Date(run.since));
  return next ? next <= now : false;
}
