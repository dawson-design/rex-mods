// Starts bots that are due with no list on screen, for as long as Rex's server runs.

import { userInfo } from "node:os";
import { explain, type Run } from "../shared/program.ts";
import { rexWith } from "../shared/rex/command.ts";
import { ASKED_WAIT_MS, type Computer, checkBots } from "./check.ts";
import { BOTS_SESSION, findBotsSession } from "./claude.ts";
import { oneStartAtATime } from "./files.ts";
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
// Rex marks its tab. It starts the way Rex's config starts this program: no shell, and this PATH
// to find it. A bot that starts meanwhile could make the Bots session too, so it waits for that.
async function openList({ run, home }: Computer) {
  if (await running(run, LIST_RUNNING)) return;
  await oneStartAtATime(home, ASKED_WAIT_MS, async () => {
    const session = await findBotsSession(run);
    const place = session
      ? ["window", "new", LIST_LABEL, "--focus=false", "-s", session]
      : ["new", BOTS_SESSION, "--window", LIST_LABEL];
    await rexWith(run)(...place, "--shell=none", "--env", "PATH", "--", "rex-bots");
  });
}

// Ends when Rex's server stops. Rex starts the program again with its server.
export async function startInBackground(computer: Computer, every: Every) {
  const ended = Promise.withResolvers<void>();
  async function check() {
    try {
      const { rex, failed } = await checkBots(computer);
      if (rex === "stopped") ended.resolve();
      if (failed) await openList(computer);
    } catch (e) {
      console.error(explain(e)); // the next check may work
    }
  }
  await check();
  const stop = every(check);
  await ended.promise;
  stop();
}
