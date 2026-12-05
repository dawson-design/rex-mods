import { homedir } from "node:os";
import { basename } from "node:path";
import { createCliRenderer } from "@opentui/core";
import { runProgram } from "../shared/program.ts";
import { everyHalfMinute, start } from "./start.tsx";

if (!process.env.REX_BLOCK) {
  console.error("rex-bots only works in a Rex terminal.");
  process.exit(1);
}

const renderer = await createCliRenderer({ exitOnCtrlC: true });
await start({
  renderer,
  run: runProgram,
  home: homedir(),
  claude: Bun.which("claude"),
  now: () => new Date(),
  every: everyHalfMinute,
  addable: basename(process.execPath) === "rex-bots", // not when run as `bun main.tsx`
});

// A check may still be running, and nothing is left to show it.
await renderer.closed;
process.exit(0);
