// Opens Claude in a Rex tab, as a bot or to help with one.

import { z } from "zod";
import { Failure, type Run, readJson } from "../shared/program.ts";
import { rexWith } from "../shared/rex/command.ts";
import type { Bot } from "./bot.ts";

// claude: where the claude program is.
export type Launcher = Readonly<{ run: Run; claude: string | null }>;

// Bots have a Rex session of their own, so a bot never opens in the middle of other work, and
// starts the same way with or without the list.
export const BOTS_SESSION = "Bots";

const Sessions = z.object({
  sessions: z.array(z.object({ session_id: z.string(), label: z.string().nullish() })),
});

// The ID of the session bots open in, or null when it isn't there yet or Rex's server isn't
// running. Looking never starts the server, which keeps running after the app quits.
export async function findBotsSession(run: Run) {
  const { stdout } = await run(["rex", "--autostart=false", "ls", "--json"]);
  const sessions = readJson(Sessions, stdout)?.sessions ?? [];
  return sessions.find(({ label }) => label === BOTS_SESSION)?.session_id ?? null;
}

// place: the rex command that makes the tab. --shell=none keeps every shell away from the prompt.
async function openClaude(
  { run, claude }: Launcher,
  place: readonly string[],
  args: readonly string[],
) {
  if (!claude) throw new Failure("claude is not on PATH.");
  return rexWith(run)(...place, "--shell=none", "--env", "PATH", "--", claude, ...args);
}

// What `rex window new --json` prints about the tab it made, and what `rex new --json` prints
// about the session it made with the tab.
const Opened = z.object({ window_id: z.string() });
const Made = z.object({ initial_windows: z.array(Opened).min(1) });

// Rex asks agents to name its session, but rex-bots finds the Bots session by its name. A prompt
// may depend on when it runs, such as one that looks at what changed since the last run, so the
// bot is told whether its schedule started it.
function role(name: string, asked: boolean) {
  const how = asked ? "the user started you by hand" : "rex-bots started you on your schedule";
  return `You're the "${name}" bot, and ${how}. Use the rex-bots skill before you begin. Don't rename the Rex session or this tab, even if you're asked to at the start.`;
}

/**
 * Opens Claude in a new tab in the Bots session, with the bot's prompt.
 * @param launcher how to run rex, and where claude is.
 * @param bot the bot to start.
 * @param session the Bots session, which is made with the bot's tab when it's null.
 * @param asked whether the user started the bot, with Run now or rex-bots run, rather than its
 * schedule.
 * @returns the new tab's ID, or null when Rex doesn't say.
 * @throws a Failure when claude isn't on PATH or Rex can't open the tab. The role is apart from
 * the prompt, so the prompt can be a slash command.
 */
export async function startBot(
  launcher: Launcher,
  { name, folder, prompt }: Bot,
  session: string | null,
  asked = false,
) {
  const place = session
    ? ["window", "new", name, "--cwd", folder, "--focus=false", "-s", session, "--json"]
    : ["new", BOTS_SESSION, "--window", name, "--cwd", folder, "--json"];
  const args = ["--append-system-prompt", role(name, asked), "--", prompt];
  const printed = await openClaude(launcher, place, args);
  if (session) return readJson(Opened, printed)?.window_id ?? null;
  return readJson(Made, printed)?.initial_windows[0]?.window_id ?? null;
}

/**
 * The first line of a run sent into a bot's tab, which says who started it, as the role does for
 * the tab's first run.
 * @param asked whether the user started the run, rather than the bot's schedule.
 */
export const startedBy = (asked: boolean) =>
  asked ? "The user started this run by hand." : "rex-bots started this run on your schedule.";

/**
 * Starts a bot's run in its own tab, where Claude has finished its last one, by sending the
 * bot's prompt to it as the next message, so the run continues the conversation.
 * @param launcher how to run rex.
 * @param bot the bot to run.
 * @param where the Bots session, and the block Claude runs in there.
 * @param asked whether the user started the run, with Run now or rex-bots run.
 * @throws a Failure when Rex can't send it.
 */
export async function continueBot(
  { run }: Launcher,
  { prompt }: Bot,
  { session, block }: Readonly<{ session: string; block: string }>,
  asked: boolean,
) {
  const message = `${startedBy(asked)}\n\n${prompt}`;
  await rexWith(run)("send", "-s", session, "-b", block, "--submit", message);
}

// People create and edit bots by talking to Claude, and the skill tells it how. This tab
// opens where they clicked.
export function askClaude(launcher: Launcher, folder: string, name: string, request: string) {
  const place = ["window", "new", name, "--cwd", folder, "--focus=true"];
  return openClaude(launcher, place, [`Use the rex-bots skill to ${request}`]);
}

// What New bot asks. what: what the bot should do, in the person's words, when they've said.
export function askForBot(launcher: Launcher, folder: string, what: string | null) {
  const told = what ? ` Here's what it should do, in my words: ${what}` : "";
  return askClaude(launcher, folder, "New bot", `help me create a bot.${told}`);
}
