// Follows Rex's events for the Bots session, which can be made, closed and made again while the
// list is open.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { z } from "zod";
import { watchTabs } from "../shared/agents/tabs.ts";
import { giveUpAfter, type Run, readJson } from "../shared/program.ts";
import type { Sleep } from "./background.ts";
import { REX_ANSWER_MS } from "./check.ts";
import { findBotsSession } from "./claude.ts";

// Passes on lines until the function it returns is called. ended: called once if the lines stop
// by themselves, as when rex ends or isn't there.
export type Follow = (onLine: (line: string) => void, ended: () => void) => () => void;

// Each of Rex's events in this session, or each of the server's own when session is null, as a
// line of JSON. Asking never starts Rex's server. Like followEvents in shared/rex/command.ts, but
// it says when rex ends, so the list can follow the events again.
export const followEvents =
  (session: string | null): Follow =>
  (onLine, ended) => {
    const args = ["--autostart=false", "events", ...(session ? ["-s", session] : []), "--json"];
    const child = spawn("rex", args, { stdio: ["ignore", "pipe", "ignore"] });
    let over = false;
    const end = () => {
      if (over) return;
      over = true;
      ended();
    };
    child.on("error", end);
    child.on("close", end);
    createInterface({ input: child.stdout }).on("line", onLine);
    return () => {
      over = true;
      child.kill();
    };
  };

// A rex that can't follow the events ends at once, so each try waits twice as long as the last,
// up to half a minute, until a line arrives.
function backoff(sleep: Sleep) {
  const [first, most] = [1000, 30_000];
  let delay = first;
  return {
    async wait() {
      await sleep(delay);
      delay = Math.min(delay * 2, most);
    },
    reset: () => {
      delay = first;
    },
  };
}

// One at a time, so an older answer can't replace a newer one. A call while one runs makes it run
// again once it's done. One that fails changes nothing, and the next call tries again.
export function oneAtATime(act: () => Promise<unknown>) {
  let [running, again] = [false, false];
  return async () => {
    again = true;
    if (running) return;
    running = true;
    while (again) {
      again = false;
      await act().catch(() => {});
    }
    running = false;
  };
}

// The server's own events that can change which session is the Bots session.
const SessionChanged = z.union([
  z.object({ type: z.enum(["session_created", "session_destroyed"]) }),
  z.object({
    type: z.literal("session_event"),
    payload: z.object({ event: z.object({ type: z.literal("session_label_changed") }) }),
  }),
]);

/**
 * Follows Rex's events for the Bots session, and follows them again when the rex that follows
 * them ends, as when it crashes or Rex's server restarts.
 * @param run runs rex, to look for the Bots session. Each look gives up after REX_ANSWER_MS, as
 * a start's calls do, so one that hangs doesn't keep the next one from looking.
 * @param follow Rex's events in a session, or the server's own when it's null.
 * @param changed called when the Bots session changes, or Claude in one of its tabs says
 * something new.
 * @param sleep waits before following the events again.
 * @returns a function that stops following them.
 */
export function watchBots(
  run: Run,
  follow: (session: string | null) => Follow,
  changed: () => void,
  sleep: Sleep = Bun.sleep,
) {
  let session: string | null = null;
  let stopSession = () => {};
  let stopServer = () => {};
  let stopped = false;
  const [sessionTries, serverTries] = [backoff(sleep), backoff(sleep)];
  const askRex = giveUpAfter(REX_ANSWER_MS, run);

  const find = oneAtATime(async () => {
    const found = await findBotsSession(askRex);
    if (stopped || found === session) return;
    stopSession();
    session = found;
    stopSession = found ? followSession(found) : () => {};
    changed();
  });

  // Looking again follows the session again, if it's still the Bots session.
  const followSession = (found: string) =>
    watchTabs((onLine) => {
      const lines = (line: string) => {
        sessionTries.reset();
        onLine(line);
      };
      return follow(found)(lines, async () => {
        if (stopped || session !== found) return;
        [session, stopSession] = [null, () => {}];
        await sessionTries.wait();
        if (!stopped) void find();
      });
    }, changed);

  // A session may have been made or closed while nothing followed the server.
  function followServer() {
    const lines = (line: string) => {
      serverTries.reset();
      if (readJson(SessionChanged, line)) void find();
    };
    stopServer = follow(null)(lines, async () => {
      await serverTries.wait();
      if (stopped) return;
      followServer();
      void find();
    });
  }

  followServer();
  void find();
  return () => {
    stopped = true;
    stopServer();
    stopSession();
  };
}
