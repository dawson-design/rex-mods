import { homedir } from "node:os";
import { basename } from "node:path";
import { createCliRenderer } from "@opentui/core";
import { runProgram } from "../shared/program.ts";
import { type Answer, give } from "../shared/usage.ts";
import { startInBackground } from "./background.ts";
import { carryOut, readCommand } from "./commands.ts";
import { everyHalfMinute, start } from "./start.tsx";
import { followEvents } from "./watch.ts";

const computer = {
  run: runProgram,
  home: homedir(),
  claude: Bun.which("claude"),
  now: () => new Date(),
};

// A bot or Claude that starts prints nothing.
function finish(answer: Answer): never {
  if (answer.text) give(answer);
  process.exit(answer.code);
}

const command = readCommand(process.argv.slice(2));
const installed = basename(process.execPath) === "rex-bots"; // not when run as `bun main.tsx`

// Rex runs this when it loads its config, once the list has been added to it. An upgrade tells
// it to stop, and a bot it's starting finishes starting first.
if (command.kind === "background") {
  const told = new Promise((resolve) => process.once("SIGTERM", resolve));
  await startInBackground(computer, everyHalfMinute, told);
  process.exit(0);
}

if (command.kind !== "open") finish(await carryOut(computer, command, installed));

if (!process.env.REX_BLOCK) {
  console.error("rex-bots only works in a Rex terminal.");
  process.exit(1);
}

const renderer = await createCliRenderer({ exitOnCtrlC: true });
const finished = await start({
  ...computer,
  renderer,
  every: everyHalfMinute,
  addable: installed,
  path: process.env.PATH ?? "",
  report: (status) => renderer.setProgramStatus(status),
  follow: followEvents,
});

// A check may still be running, and nothing is left to show it, but a bot it's starting finishes
// starting, so its run isn't lost.
await renderer.closed;
await finished();
process.exit(0);
