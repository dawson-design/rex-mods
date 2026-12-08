// A bot is a Markdown file: its settings between two --- lines, then its prompt.

import { z } from "zod";
import { AgentSetting } from "../shared/agents/agents.ts";
import { STRIPE_COLORS, type StripeColor } from "../shared/screen/stripe.ts";
import { nextRun } from "./schedule.ts";

const NAME_ERROR = `"name" must be one line of text that doesn't start with "-".`;
const SCHEDULE_ERROR = `"schedule" must be a cron schedule, such as "0 9 * * 1-5".`;
const FOLDER_ERROR = `"folder" must start with / or ~/.`;
const TAB_ERROR = `"tab" must be new or same.`;
/** The colors a bot's stripe can be, besides auto, which picks one from the bot's file name. */
export const BOT_COLORS = STRIPE_COLORS;
export type BotColor = StripeColor;
const COLOR_ERROR = `"color" must be auto, ${BOT_COLORS.slice(0, -1).join(", ")} or ${BOT_COLORS.at(-1)}.`;
const SAME_ERROR = `"tab: same" needs an agent that says when it has finished, such as claude or codex.`;

function scheduleProblem(schedule: string) {
  try {
    return nextRun(schedule, new Date(0)) ? null : `"schedule" never happens: ${schedule}`;
  } catch (e) {
    return `"schedule" can't be read: ${e instanceof Error ? e.message : e}`;
  }
}

// name: also the name of the bot's tab in Rex, which is how its last run is found again.
// schedule: a cron schedule in the computer's own time zone.
// folder: where the agent starts.
// agent: the agent that runs it, Claude unless the file chooses another, as shared/agents/agents.ts
// lists.
// tab: new to give each run a tab of its own, which rex-bots closes once the agent has finished,
// or same to keep one tab, where each run continues the conversation once the last has finished.
// Either way, rex-bots can tell only when an agent that reports its status has finished, so same
// needs one, and the tabs of one that doesn't are left for you to close.
// color: the color of the bot's stripe in the list, or auto to have one picked from its file name.
const Bot = z
  .object({
    name: z
      .string(NAME_ERROR)
      .trim()
      .regex(/^[^-\p{Cc}]\P{Cc}*$/u, NAME_ERROR),
    schedule: z.string(SCHEDULE_ERROR).superRefine((schedule, context) => {
      const problem = scheduleProblem(schedule);
      if (problem) context.addIssue(problem);
    }),
    folder: z.string(FOLDER_ERROR).regex(/^~?\//, FOLDER_ERROR),
    agent: AgentSetting,
    tab: z.enum(["new", "same"], TAB_ERROR).default("new"),
    color: z.enum(["auto", ...BOT_COLORS], COLOR_ERROR).default("auto"),
    prompt: z.string().trim().min(1, "The bot needs a prompt below its settings."),
  })
  .refine(({ agent, tab }) => tab === "new" || agent.app !== null, {
    message: SAME_ERROR,
    path: ["tab"],
  })
  .readonly();
export type Bot = z.infer<typeof Bot>;

type Parsed = Readonly<{ ok: true; bot: Bot } | { ok: false; error: string }>;
export type BotFile = Readonly<{ file: string }> & Parsed;

const SETTINGS_AND_PROMPT = /^---\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n(.*))?$/s;

function parseBot(text: string, home: string): Parsed {
  const [, settings, prompt = ""] = text.match(SETTINGS_AND_PROMPT) ?? [];
  if (settings === undefined) {
    return { ok: false, error: "The file must start with its settings, between two --- lines." };
  }
  try {
    const { data, error } = Bot.safeParse(Object.assign({}, Bun.YAML.parse(settings), { prompt }));
    if (!data) return { ok: false, error: error.issues[0]?.message ?? "unknown error" };
    return { ok: true, bot: { ...data, folder: data.folder.replace(/^~/, () => home) } };
  } catch (e) {
    return {
      ok: false,
      error: `The settings can't be read: ${e instanceof Error ? e.message : e}`,
    };
  }
}

// Two bots can't share a name, so the first file keeps it.
export function parseBots(
  files: readonly Readonly<{ file: string; text: string }>[],
  home: string,
): BotFile[] {
  const owners = new Map<string, string>(); // the file that has each name
  return files.map(({ file, text }) => {
    const parsed = parseBot(text, home);
    if (!parsed.ok) return { file, ...parsed };
    const { name } = parsed.bot;
    const owner = owners.get(name);
    if (owner) return { file, ok: false, error: `${owner} already has a bot named "${name}".` };
    owners.set(name, file);
    return { file, ...parsed };
  });
}
