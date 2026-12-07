// Follows Rex's events for the Bots session, which can be made, closed and made again while the
// list is open.

import { z } from "zod";
import { watchTabs } from "../shared/claude/tabs.ts";
import { type Run, readJson } from "../shared/program.ts";
import type { Follow } from "../shared/rex/command.ts";
import { findBotsSession } from "./claude.ts";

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

// follow: Rex's events in a session, or the server's own when it's null. changed: called when
// the Bots session changes, or Claude in one of its tabs says something new.
export function watchBots(
  run: Run,
  follow: (session: string | null) => Follow,
  changed: () => void,
) {
  let session: string | null = null;
  let stopSession = () => {};
  let stopped = false;
  const find = oneAtATime(async () => {
    const found = await findBotsSession(run);
    if (stopped || found === session) return;
    stopSession();
    session = found;
    stopSession = found ? watchTabs(follow(found), changed) : () => {};
    changed();
  });
  const stopServer = follow(null)((line) => {
    if (readJson(SessionChanged, line)) void find();
  });
  void find();
  return () => {
    stopped = true;
    stopServer();
    stopSession();
  };
}
