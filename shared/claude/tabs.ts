// Reads from Rex which tabs are open, and what Claude says it's doing in its own.

import { z } from "zod";
import { NoAnswer, type Run, readJson } from "../program.ts";
import type { Follow } from "../rex/command.ts";

// What Claude says it's doing, in Rex's own words for it.
export const CLAUDE_STATES = ["idle", "working", "blocked", "done", "error"] as const;
export type ClaudeState = (typeof CLAUDE_STATES)[number];
// block: the block of the tab Claude runs in, or null when Claude isn't there or wasn't asked.
export type Tab = Readonly<{
  id: string;
  label: string;
  claude: ClaudeState | null;
  block: string | null;
}>;

const Layer = z.object({ blocks: z.array(z.object({ block_id: z.string() })) });
const Window = z.object({ window_id: z.string(), label: z.string(), layers: z.array(Layer) });
const Windows = z.object({ windows: z.array(Window) });

// A state Rex adds later counts as none.
const State = z.enum(CLAUDE_STATES).nullish().catch(null);
const StatusRecord = z.object({
  id: z.string().nullish(),
  effective_app: z.string().nullish(),
  state: State,
});
const Status = z.object({ records: z.array(StatusRecord) });

// Outside Rex there are no tabs. Throws NoAnswer when Rex doesn't list them. isClaudeTab: whether this tab, by its ID and name, is one
// Claude was started in. session: the Rex session to read, which is this terminal's when left out. It
// goes with every command, because in a Rex terminal rex looks for a block only in the
// terminal's own session unless it's told which.
export async function readTabs(
  run: Run,
  isClaudeTab: (tab: Readonly<{ id: string; label: string }>) => boolean,
  session?: string,
): Promise<Tab[]> {
  const scope = session ? ["-s", session] : [];
  const result = await run(["rex", "window", "ls", ...scope, "--json"]);
  const listed = result.code === 0 ? readJson(Windows, result.stdout) : null;
  // An empty answer would read as every tab closed, so a caller could forget tabs that are open.
  if (!listed) throw new NoAnswer("Rex didn't list its tabs.");
  const { windows } = listed;
  return Promise.all(
    windows.map(async (window) => {
      const { window_id: id, label } = window;
      const found = isClaudeTab({ id, label }) ? await claudeState(run, window, scope) : null;
      return { id, label, claude: found?.state ?? null, block: found?.block ?? null };
    }),
  );
}

// What Claude says, and the block it says it in, or null when Claude says nothing there. The tab
// may have been split, so Claude can be in any of its blocks.
async function claudeState(run: Run, { layers }: z.infer<typeof Window>, scope: readonly string[]) {
  const blocks = layers.flatMap((layer) => layer.blocks);
  const statuses = await Promise.all(
    blocks.map(async ({ block_id }) => {
      const argv = ["rex", "block", "call", ...scope, "-b", block_id, "program_status"];
      const result = await run(argv);
      const records = readJson(Status, result.stdout)?.records ?? [];
      return records.map((record) => ({ ...record, block: block_id }));
    }),
  );
  const own = statuses
    .flat()
    .find(({ id, effective_app }) => !id && effective_app === "claude-code");
  return own ? { state: own.state ?? null, block: own.block } : null;
}

const Report = z.object({
  id: z.string().nullish(),
  record: z.object({ state: State }).nullish(),
});
const TabsChanged = z.object({ type: z.literal("session_view_changed") });
const BlockReported = z.object({
  type: z.literal("block_event"),
  payload: z.object({
    block_id: z.string(),
    name: z.string().startsWith("program_status_"),
    payload: Report,
  }),
});
const RexEvent = z.object({
  payload: z.object({ event: z.discriminatedUnion("type", [TabsChanged, BlockReported]) }),
});

// Claude reports every step it takes, so a report counts only when its state is new.
export function watchTabs(follow: Follow, changed: () => void) {
  const states = new Map<string, ClaudeState | null>(); // by block
  return follow((line) => {
    const event = readJson(RexEvent, line)?.payload.event;
    if (!event) return;
    if (event.type === "session_view_changed") return changed();
    const { block_id, payload } = event.payload;
    const state = payload.record?.state ?? null;
    if (payload.id || (states.get(block_id) ?? null) === state) return;
    states.set(block_id, state);
    changed();
  });
}
