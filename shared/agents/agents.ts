// The coding agents the mods can start in a Rex tab, and how each is started. rex-prs starts one
// on a PR, and rex-bots starts one for each bot's run. tabs.ts reads what an agent says it's doing,
// for the agents that say.

import { z } from "zod";

/**
 * An agent the mods can start.
 * name: how the mods name it on screen. program: what's looked for on PATH. app: the name it
 * reports its status under, with Rex's Program Status Protocol, or null when it reports none.
 * args: what follows the program, given the prompt and the instructions that go with it, or null
 * when there are none. Agents that take no instructions of their own get them at the start of the
 * prompt.
 */
export type Agent = Readonly<{
  name: string;
  program: string;
  app: string | null;
  args: (prompt: string, instructions: string | null) => readonly string[];
}>;

// The prompt with the instructions before it, for agents that take no instructions apart from it.
const withInstructions = (prompt: string, instructions: string | null) =>
  instructions ? `${instructions}\n\n${prompt}` : prompt;

// After --, the prompt is read as the prompt even when it starts with -, as a slash command never
// does but a bot's prompt might.
const appended = (prompt: string, instructions: string | null) => [
  ...(instructions ? ["--append-system-prompt", instructions] : []),
  "--",
  prompt,
];

/** The agents the mods know by name, by the name a setting gives. claude is the default. */
export const KNOWN = {
  claude: { name: "Claude", program: "claude", app: "claude-code", args: appended },
  codex: {
    name: "Codex",
    program: "codex",
    app: "codex", // from Codex 0.174, which reports its status itself
    args: (prompt, instructions) => [withInstructions(prompt, instructions)],
  },
  gemini: {
    name: "Gemini",
    program: "gemini",
    app: null,
    args: (prompt, instructions) => [
      "--prompt-interactive",
      withInstructions(prompt, instructions),
    ],
  },
  copilot: {
    name: "Copilot",
    program: "copilot",
    app: null,
    args: (prompt, instructions) => ["--interactive", withInstructions(prompt, instructions)],
  },
  pi: { name: "Pi", program: "pi", app: null, args: appended },
  cursor: {
    name: "Cursor",
    program: "cursor-agent",
    app: null,
    args: (prompt, instructions) => [withInstructions(prompt, instructions)],
  },
} as const satisfies Record<string, Agent>;

export const DEFAULT_AGENT: Agent = KNOWN.claude;

/**
 * The name of the known agent that reports its status as app, or null when none does.
 * @param app the name a status record gives, as Rex's effective_app.
 */
export const agentReporting = (app: string | null) =>
  Object.values(KNOWN).find((agent) => agent.app !== null && agent.app === app)?.name ?? null;

/** The names of every agent the mods know reports its status, so tabs.ts reads only theirs. */
export const STATUS_APPS: readonly string[] = Object.values(KNOWN).flatMap(({ app }) =>
  app ? [app] : [],
);

const names = Object.keys(KNOWN) as [keyof typeof KNOWN, ...(keyof typeof KNOWN)[]];

/** The message a setting that names no agent gets. */
export const AGENT_ERROR = `"agent" must be one of ${names.join(", ")}, or a command such as ["my-agent", "--flag"].`;

// Another agent, given as its command: the program, then what goes before the prompt. It reports
// no status, and gets its instructions at the start of the prompt.
const commandAgent = ([program, ...before]: readonly [string, ...string[]]): Agent => ({
  name: program,
  program,
  app: null,
  args: (prompt, instructions) => [...before, withInstructions(prompt, instructions)],
});

/**
 * Parses a setting that chooses an agent: one of KNOWN's names, or a command as a list, such as
 * ["my-agent", "--flag"]. Left out, it's Claude. Fails with AGENT_ERROR.
 */
export const AgentSetting = z
  .union(
    [z.enum(names, AGENT_ERROR), z.tuple([z.string().min(1)], z.string(), AGENT_ERROR).readonly()],
    AGENT_ERROR,
  )
  .optional()
  .transform((value): Agent => {
    if (value === undefined) return DEFAULT_AGENT;
    return typeof value === "string" ? KNOWN[value] : commandAgent(value);
  });
