// Reads the bots, and starts one that's due.

import { z } from "zod";
import { readTabs } from "../shared/claude/tabs.ts";
import { explain, Failure, type Run, readJson } from "../shared/program.ts";
import { rexWith } from "../shared/rex/command.ts";
import type { Bot, BotFile } from "./bot.ts";
import { readBots, readRuns, saveRuns } from "./files.ts";
import { dueBot, type Runs, recordRun, trackRuns } from "./schedule.ts";

export type Computer = Readonly<{
  run: Run;
  home: string;
  claude: string | null; // where the claude program is
  now: () => Date;
}>;

// started: the bot this check started, and the reason if it couldn't.
export type Checked = Readonly<{
  at: Date;
  files: readonly BotFile[];
  runs: Runs;
  started: Readonly<{ name: string; error: string | null }> | null;
}>;

export async function checkBots(computer: Computer): Promise<Checked> {
  const { run, home } = computer;
  const [appOpen, busy] = await Promise.all([isAppOpen(run), busyBots(run, readBots(home))]);
  // Nothing waits between reading the runs and saving them, so two open lists don't start the
  // same bot. It's saved before the bot starts, so a restart doesn't start it twice.
  const now = computer.now();
  const files = readBots(home);
  const tracked = trackRuns(files, readRuns(home), now);
  const due = appOpen ? dueBot(files, tracked, busy, now) : null;
  const runs = due ? recordRun(tracked, due.file, now) : tracked;
  saveRuns(home, runs);
  const started = due && { name: due.bot.name, error: await start(computer, due.bot) };
  return { at: now, files, runs, started };
}

const Client = z.object({
  connection_state: z.string().nullish(),
  info: z.object({ kind: z.string().nullish() }).nullish(),
});
const Clients = z.object({ clients: z.array(Client) });

// Rex's server keeps this program running after the app quits, when nobody's there to see a bot.
async function isAppOpen(run: Run) {
  const { stdout } = await run(["rex", "client", "ls", "--json"]);
  const clients = readJson(Clients, stdout)?.clients ?? [];
  return clients.some(
    ({ info, connection_state }) => info?.kind === "app" && connection_state === "connected",
  );
}

async function busyBots(run: Run, files: readonly BotFile[]) {
  const names = files.flatMap((file) => (file.ok ? [file.bot.name] : []));
  const tabs = await readTabs(run, (label) => names.includes(label));
  return tabs
    .filter(({ claude }) => claude === "working" || claude === "blocked")
    .map(({ label }) => label);
}

// --shell=none keeps every shell away from the prompt.
async function start({ run, claude }: Computer, { name, folder, prompt }: Bot) {
  try {
    if (!claude) throw new Failure("claude is not on PATH.");
    const tab = [name, "--cwd", folder, "--shell=none", "--env", "PATH", "--focus=false"];
    await rexWith(run)("window", "new", ...tab, "--", claude, "--", prompt);
    return null;
  } catch (e) {
    return explain(e);
  }
}
