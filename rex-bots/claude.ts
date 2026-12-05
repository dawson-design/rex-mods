// Opens Claude in a Rex tab, as a bot or to help with one.

import { Failure, type Run } from "../shared/program.ts";
import { rexWith } from "../shared/rex/command.ts";
import type { Bot } from "./bot.ts";

// claude: where the claude program is.
export type Launcher = Readonly<{ run: Run; claude: string | null }>;
type Tab = Readonly<{ name: string; folder: string; focus: boolean }>;

// --shell=none keeps every shell away from the prompt.
async function openClaude({ run, claude }: Launcher, tab: Tab, args: readonly string[]) {
  if (!claude) throw new Failure("claude is not on PATH.");
  const place = [tab.name, "--cwd", tab.folder, `--focus=${tab.focus}`];
  const command = ["--shell=none", "--env", "PATH", "--", claude, ...args];
  await rexWith(run)("window", "new", ...place, ...command);
}

// Rex asks agents to name its session, but a bot's session is the one the user works in.
const role = (name: string) =>
  `You're the "${name}" bot, and rex-bots started you on your schedule. Use the rex-bots skill before you begin. Don't rename the Rex session or this tab, even if you're asked to at the start.`;

// The role is apart from the prompt, so the prompt can be a slash command.
export function startBot(launcher: Launcher, { name, folder, prompt }: Bot) {
  const args = ["--append-system-prompt", role(name), "--", prompt];
  return openClaude(launcher, { name, folder, focus: false }, args);
}

// People create and edit bots by talking to Claude, and the skill tells it how.
export const askClaude = (launcher: Launcher, folder: string, name: string, request: string) =>
  openClaude(launcher, { name, folder, focus: true }, [`Use the rex-bots skill to ${request}`]);
