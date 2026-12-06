import { homedir } from "node:os";
import { basename } from "node:path";
import { createCliRenderer } from "@opentui/core";
import { settingsFile } from "./settings.ts";
import { start } from "./start.tsx";

const home = homedir();
const inRex = Boolean(process.env.REX_BLOCK);
const path = `${home}/.config/github-prs/settings.json`;
const file = settingsFile(path, home);
const loaded = file.load();
if (!loaded.ok) {
  console.error(`${path} is not valid: ${loaded.error}`);
  process.exit(1);
}

const renderer = await createCliRenderer({ exitOnCtrlC: true });
await start({
  renderer,
  host: loaded.settings.host,
  saveHost: file.saveHost,
  checkouts: file.checkouts,
  home,
  claude: Bun.which("claude"),
  addable: inRex && basename(process.execPath) === "github-prs", // not when run as `bun main.tsx`
  report: (status) => renderer.setProgramStatus(status),
});

// A refresh may still be running, and nothing is left to show it.
await renderer.closed;
process.exit(0);
