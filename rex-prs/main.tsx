// The rex-prs program: answers --help and --version, or opens the list in this terminal.

import { homedir } from "node:os";
import { basename } from "node:path";
import { createCliRenderer } from "@opentui/core";
import { explain } from "../shared/program.ts";
import { answerFlags, give } from "../shared/usage.ts";
import { VERSION } from "../shared/version.ts";
import { moveOldFolders } from "./rex/rename.ts";
import { settingsFile } from "./settings.ts";
import { start } from "./start.tsx";

const USAGE = `rex-prs lists your open GitHub PRs and the ones waiting for your review, in a Rex tab.

rex-prs              open the list
rex-prs --help | -h  print the usage, exit 0
rex-prs --version    print "rex-prs ${VERSION}", exit 0
anything else           the usage on stderr, exit 2`;

// Before the settings are read or the screen is set up, so a broken settings file, or a terminal
// outside Rex, can't get in the way. The modules imported above still load first.
const answer = answerFlags("rex-prs", USAGE, process.argv.slice(2));
if (answer) give(answer);

const home = homedir();
// github-prs, as the list was called up to 1.0.0, kept its settings and marks in folders of its
// own name.
try {
  moveOldFolders(home);
} catch (e) {
  console.error(explain(e));
  process.exit(1);
}
const inRex = Boolean(process.env.REX_BLOCK);
const path = `${home}/.config/rex-prs/settings.json`;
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
  addable: inRex && basename(process.execPath) === "rex-prs", // not when run as `bun main.tsx`
  report: (status) => renderer.setProgramStatus(status),
});

// A refresh may still be running, and nothing is left to show it.
await renderer.closed;
process.exit(0);
