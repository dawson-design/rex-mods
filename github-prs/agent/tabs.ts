// Reads from Rex which tabs are open, and what each agent says it's doing in its own.

import { z } from "zod";
import { type Run, readJson } from "../program.ts";
import type { Follow } from "../rex/command.ts";
import { AGENT_STATES, type AgentState, isAgentTab, type Tab } from "./tab.ts";

const Layer = z.object({ blocks: z.array(z.object({ block_id: z.string() })) });
const Window = z.object({ window_id: z.string(), label: z.string(), layers: z.array(Layer) });
const Windows = z.object({ windows: z.array(Window) });

// A state Rex adds later counts as none.
const State = z.enum(AGENT_STATES).nullish().catch(null);
const StatusRecord = z.object({
  id: z.string().nullish(),
  state: State,
});
const Status = z.object({ records: z.array(StatusRecord) });

// Outside Rex there are no tabs.
export async function readTabs(run: Run): Promise<Tab[]> {
  const result = await run(["rex", "window", "ls", "--json"]);
  const windows = readJson(Windows, result.stdout)?.windows ?? [];
  return Promise.all(
    windows.map(async (window) => ({
      id: window.window_id,
      label: window.label,
      agent: isAgentTab(window.label) ? await agentState(run, window) : null,
    })),
  );
}

// The tab may have been split, so the agent can be in any of its blocks.
async function agentState(run: Run, { layers }: z.infer<typeof Window>) {
  const blocks = layers.flatMap((layer) => layer.blocks);
  const statuses = await Promise.all(
    blocks.map(async ({ block_id }) => {
      const result = await run(["rex", "block", "call", "-b", block_id, "program_status"]);
      return readJson(Status, result.stdout)?.records ?? [];
    }),
  );
  // A record with an ID is about part of the agent's work, such as a subagent.
  return statuses.flat().find(({ id, state }) => !id && state)?.state ?? null;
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

// Agents report every step they take, so a report counts only when its state is new.
export function watchTabs(follow: Follow, changed: () => void) {
  const states = new Map<string, AgentState | null>(); // by block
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
