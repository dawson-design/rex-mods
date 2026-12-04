import { homedir } from "node:os";
import { basename } from "node:path";
import { createCliRenderer } from "@opentui/core";
import { settingsFile } from "./settings.js";
import { start } from "./start.js";

const home = homedir();
const inRex = Boolean(process.env.REX_BLOCK);
const path = `${home}/.config/github-prs/settings.json`;
const settings = settingsFile(path, home);
const { ok, error } = settings.load();
if (!ok) {
  console.error(`${path} is not valid: ${error}`);
  process.exit(1);
}

const renderer = await createCliRenderer({ exitOnCtrlC: true });
start({
  renderer, settings, home,
  claude: Bun.which("claude"),
  addable: inRex && basename(process.execPath) === "github-prs", // not when run as `bun main.js`
  report: (status) => renderer.setProgramStatus(status),
});

// A refresh may still be running, and nothing is left to show it.
await renderer.closed;
process.exit(0);
