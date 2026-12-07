// What rex-bots does with the arguments it's given. main.tsx opens the list or starts the
// background program, and this answers everything else at once, for a person in a terminal or
// for Rex's command palette.

import { explain, Failure } from "../shared/program.ts";
import { type Answer, answerFlags } from "../shared/usage.ts";
import { VERSION } from "../shared/version.ts";
import { type Computer, runBot, whyNotStarted } from "./check.ts";
import { askForBot } from "./claude.ts";
import { installSkill, makeBotsFolder, readBots } from "./files.ts";
import { scheduleShown } from "./words.ts";

// What --help prints, and what goes to stderr with exit 2 for arguments rex-bots doesn't know.
// A test pins every line, so a change to it is seen.
export const USAGE = `rex-bots                open the list
rex-bots background     start bots without the list
rex-bots list           print the bots as JSON, for Rex's picker:
                        [{"file":"check-github.md","name":"Check GitHub","schedule":"Weekdays at 09:00, 13:00"}]
                        only bots whose file has no mistake
rex-bots run FILE       start that bot now, by Run now's rules
                        exit 0 when started
                        exit 1 with the reason on stderr
rex-bots new [WHAT...]  open Claude to make a bot, as New bot does
                        WHAT is what the bot should do
rex-bots --help | -h    print these lines, exit 0
rex-bots --version      print "rex-bots ${VERSION}", exit 0
anything else           the usage on stderr, exit 2`;

// open: the list, on screen. what: what the bot should do, in the person's words.
export type Command = Readonly<
  | { kind: "open" }
  | { kind: "background" }
  | { kind: "list" }
  | { kind: "run"; file: string }
  | { kind: "new"; what: string | null }
  | { kind: "answer"; answer: Answer }
>;

// A flag where FILE goes, such as --help.
const isFlag = (arg: string | undefined) => arg !== undefined && /^--?[A-Za-z][\w-]*$/.test(arg);

// WHAT is your own words, which Rex's palette passes as one and may start with a dash, so only
// the flags rex-bots answers count where it goes.
const isOwnFlag = (arg: string | undefined) =>
  arg !== undefined && ["--help", "-h", "--version"].includes(arg);

/**
 * Reads what rex-bots was asked to do from its arguments.
 * @param args the arguments after the program's name.
 * @returns open for none; background or list alone; run with one FILE; new with any words of
 * WHAT, or none; and otherwise answer, with what to print and exit with: the usage and 0 for
 * --help or -h, also after new or run, the version and 0 for --version, and the usage and 2 for
 * anything else, such as a flag where FILE goes. After new, only --help, -h and --version are
 * flags, and other words that start with a dash are WHAT.
 */
export function readCommand(args: readonly string[]): Command {
  const [name, ...rest] = args;
  switch (name) {
    case undefined:
      return { kind: "open" };
    case "new":
      if (isOwnFlag(rest[0])) return answer(rest);
      return { kind: "new", what: rest.join(" ").trim() || null };
    case "run": {
      if (isFlag(rest[0])) return answer(rest);
      const [file] = rest;
      if (file !== undefined && rest.length === 1) return { kind: "run", file };
      break;
    }
    case "list":
    case "background":
      if (rest.length === 0) return { kind: name };
      break;
  }
  return answer(args);
}

// The help or version for flags rex-bots knows, and the usage with exit 2 for anything else.
function answer(args: readonly string[]): Command {
  return { kind: "answer", answer: answerFlags("rex-bots", USAGE, args) ?? usageError };
}

const usageError = { text: USAGE, code: 2 };

// Rex's picker shows each bot's schedule as the bot's row in the list does.
function listBots(home: string) {
  const bots = readBots(home).flatMap((found) =>
    found.ok
      ? [{ file: found.file, name: found.bot.name, schedule: scheduleShown(found.bot.schedule) }]
      : [],
  );
  return JSON.stringify(bots);
}

async function runFile(computer: Computer, file: string) {
  const checked = await runBot(computer, file);
  const found = checked.files.find((botFile) => botFile.file === file);
  const why = checked.failed && found ? whyNotStarted(checked, found) : null;
  if (why) throw new Failure(why);
}

type Asked = Exclude<Command, { kind: "open" | "background" }>;

// Claude is told to use the skill, and an upgrade can change it, so the installed program writes
// it first, as the list does when it starts. Claude still opens when it can't be written, as it
// can help with the skill that's there, or without one, and then you're told why.
async function newBot(computer: Computer, what: string | null, installed: boolean, warn: Warn) {
  const why = installed ? whySkillNotWritten(computer.home) : null;
  await askForBot(computer, makeBotsFolder(computer.home), what);
  if (why) warn(why);
}

// Null once the skill is written.
function whySkillNotWritten(home: string) {
  try {
    installSkill(home);
    return null;
  } catch (e) {
    return `Claude opened, but the rex-bots skill couldn't be written, so it may use an older one or none. ${explain(e)}`;
  }
}

async function act(
  computer: Computer,
  command: Asked,
  installed: boolean,
  warn: Warn,
): Promise<Answer> {
  switch (command.kind) {
    case "answer":
      return command.answer;
    case "list":
      return { text: listBots(computer.home), code: 0 };
    case "run":
      await runFile(computer, command.file);
      return started;
    case "new":
      await newBot(computer, command.what, installed, warn);
      return started;
  }
}

// A bot or Claude started, which prints nothing.
const started = { text: "", code: 0 };

type Warn = (text: string) => void;

/**
 * Carries out a command that doesn't open the list, for a person in a terminal or for Rex's
 * command palette.
 * @param computer where the bots are, and how to reach Rex and Claude.
 * @param command what readCommand read.
 * @param installed whether this is the installed program, which writes the skill. One run from
 * source doesn't.
 * @param warn where to say what went wrong when the command still worked: stderr unless given.
 * new says so once Claude is open, when the skill couldn't be written.
 * @returns what to print, and the code to exit with. Nothing is printed when a bot or Claude
 * starts. A reason is one line, for Rex to show, with code 1.
 */
export async function carryOut(
  computer: Computer,
  command: Asked,
  installed = false,
  warn: Warn = (text) => console.error(text),
): Promise<Answer> {
  try {
    return await act(computer, command, installed, warn);
  } catch (e) {
    return { text: explain(e).replace(/\s*\n\s*/g, " "), code: 1 };
  }
}
