// Starts bots that are due with no list on screen, for as long as Rex's server runs.

import { userInfo } from "node:os";
import { explain, type Run } from "../shared/program.ts";
import { type Computer, checkBots } from "./check.ts";
import type { Every } from "./start.tsx";

// The whole command line of this program while it runs, for pgrep. Rex's config asks before it
// starts another, and the list asks so it can say. A command that only mentions the program,
// such as one an agent runs to look for it, must not count.
export const RUNNING = "^([^ ]*/)?rex-bots background$";

const running = async (run: Run, pattern: string) =>
  (await run(["pgrep", "-U", String(userInfo().uid), "-f", pattern])).code === 0;

export const isRunning = (run: Run) => running(run, RUNNING);

// Ends when Rex's server stops. Rex starts the program again with its server.
export async function startInBackground(computer: Computer, every: Every) {
  const ended = Promise.withResolvers<void>();
  async function check() {
    try {
      const { rex } = await checkBots(computer);
      if (rex === "stopped") ended.resolve();
    } catch (e) {
      console.error(explain(e)); // the next check may work
    }
  }
  await check();
  const stop = every(check);
  await ended.promise;
  stop();
}
