// Starts bots that are due with no list on screen, for as long as Rex's server runs.

import { userInfo } from "node:os";
import { explain, giveUpAfter, type Run } from "../shared/program.ts";
import { rexWith } from "../shared/rex/command.ts";
import { VERSION } from "../shared/version.ts";
import { ASKED_WAIT_MS, type Computer, checkBots, REX_ANSWER_MS } from "./check.ts";
import { BOTS_SESSION, findBotsSession } from "./claude.ts";
import { oneStartAtATime, readRuns, recordProgram, saveRuns } from "./files.ts";
import { recordShown } from "./schedule.ts";
import type { Every } from "./start.tsx";

// The whole command line of this program while it runs, for pgrep. Rex's config asks before it
// starts another, and the list asks so it can say. A command that only mentions the program,
// such as one an agent runs to look for it, must not count.
export const RUNNING = "^([^ ]*/)?rex-bots background$";
const LIST_RUNNING = "^([^ ]*/)?rex-bots$"; // the list's, in the same way

// Only this user's programs, whose whole command line matches the pattern.
const pgrep = (run: Run, pattern: string) =>
  run(["pgrep", "-U", String(userInfo().uid), "-f", pattern]);
const running = async (run: Run, pattern: string) => (await pgrep(run, pattern)).code === 0;

/**
 * Whether this user's program that starts bots is running, as the list says in its first line.
 * @param run runs pgrep.
 * @returns true when it is, and false when it isn't or pgrep can't be run.
 */
export const isRunning = (run: Run) => running(run, RUNNING);

// The PIDs of the programs that start bots.
export async function findRunning(run: Run) {
  const { stdout } = await pgrep(run, RUNNING);
  return stdout.split("\n").filter((line) => /^\d+$/.test(line));
}

// Waits this many milliseconds. Tests pass one that doesn't.
export type Sleep = (ms: number) => Promise<unknown>;

// Stops each of these programs by its PID, and waits until they've gone, for at most 5 seconds.
// Resolves with whether they all stopped.
export async function stopRunning(run: Run, pids: readonly string[], sleep: Sleep = Bun.sleep) {
  await Promise.all(pids.map((pid) => run(["kill", pid])));
  for (let tries = 0; tries < 50; tries++) {
    const left = await findRunning(run);
    if (!pids.some((pid) => left.includes(pid))) return true;
    await sleep(100);
  }
  return false;
}

const LIST_LABEL = "Bots"; // what Rex's palette action looks for

// With no screen of its own, this program can't say why a bot didn't start, but the list can, and
// Rex marks its tab. It's opened once for each reason, so bots that keep failing the same way
// don't open it again after you close it. The reason counts as shown once the list is open, so
// when it can't open, the next failure tries again. It starts the way Rex's config starts this
// program: no shell, and this PATH to find it. A bot that starts meanwhile could make the Bots
// session too, so it waits for that, unless it's told to stop, and only then asks whether the
// list is running, as it may have opened or closed meanwhile.
async function openList({ run: given, home }: Computer, reason: string, stop: AbortSignal) {
  const run = giveUpAfter(REX_ANSWER_MS, given);
  const open = async () => {
    const listed = await running(run, LIST_RUNNING); // and shows the reason
    if (!listed) {
      const session = await findBotsSession(run);
      const place = session
        ? ["window", "new", LIST_LABEL, "--focus=false", "-s", session]
        : ["new", BOTS_SESSION, "--window", LIST_LABEL];
      await rexWith(run)(...place, "--shell=none", "--env", "PATH", "--", "rex-bots");
    }
    saveRuns(home, recordShown(readRuns(home), reason));
  };
  await oneStartAtATime(home, ASKED_WAIT_MS, open, stop);
}

/**
 * Starts bots that are due, at once and then at each call from every, for as long as Rex's
 * server runs. A check that fails is written to stderr, and the next one tries again. The
 * program's PID is recorded first, so an upgrade knows Rex started it from rex-bots.lua as it is.
 * When it can't be, that's written to stderr too, and the program starts bots all the same.
 * @param computer where the bots are, and how to reach Rex and Claude.
 * @param every calls the check again and again, until the function it returns is called.
 * @param told resolves when the program is told to stop, as an upgrade does. A bot that's
 * starting then finishes starting, so its run isn't lost, but the program doesn't wait to open
 * the list, so it stops in the time an upgrade gives it.
 * @returns a promise that resolves once Rex's server has stopped, or the program was told to
 * stop, and no check is left running. Rex starts the program again with its server.
 */
export async function startInBackground(
  computer: Computer,
  every: Every,
  told: Promise<unknown> = new Promise(() => {}),
) {
  try {
    recordProgram(computer.home, { pid: String(process.pid), version: VERSION });
  } catch (e) {
    console.error(explain(e)); // an upgrade may take it for an old program, and swap it
  }
  const ended = Promise.withResolvers<void>();
  const stopping = new AbortController();
  const checking = new Set<Promise<void>>();
  async function check() {
    try {
      const { rex, unshown } = await checkBots(computer, false);
      if (rex === "stopped") ended.resolve();
      if (unshown && !stopping.signal.aborted) await openList(computer, unshown, stopping.signal);
    } catch (e) {
      console.error(explain(e)); // the next check may work
    }
  }
  function tick() {
    if (stopping.signal.aborted) return;
    const one = check();
    checking.add(one);
    return one.finally(() => checking.delete(one));
  }
  await tick();
  const stop = every(tick);
  await Promise.race([ended.promise, told]);
  stopping.abort();
  stop();
  await Promise.all(checking);
}
