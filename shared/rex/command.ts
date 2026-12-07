// Rex's command line.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { z } from "zod";
import { Failure, firstLine, type Result, type Run, readJson, TIMED_OUT } from "../program.ts";

// Runs rex with args, and resolves with what it prints. Throws a Failure that says why when
// there's no rex, as outside Rex, when the rex command is too old for what the mods pass, naming
// its version, when rex didn't answer in the time run gives it, or when rex fails, in Rex's words.
export const rexWith =
  (run: Run) =>
  async (...args: string[]) => {
    const result = await run(["rex", ...args]);
    if (result.code === 127) throw new Failure("This only works in a Rex terminal.");
    if (result.code === TIMED_OUT) throw new Failure("Rex didn't answer in time.");
    if (isTooOld(result)) throw new Failure(tooOldMessage(await commandVersion(run)));
    if (result.code !== 0) throw new Failure(`Rex: ${firstLine(result.stderr || result.stdout)}`);
    return result.stdout;
  };

// What a rex command too old for these mods says about what they pass that it doesn't know. By
// Rex's changelog, --env and rex open came in 0.1.0-preview.26, and --interactive just after
// 0.1.0-preview.13. A 0.1.0-preview.25 rex knows every other command and flag they pass. Any
// other unknown flag or command is a mistake in the call, not an old Rex, so Rex's own error
// shows.
const TOO_OLD_SAYS = [
  "Error: unknown flag: --env",
  `Error: unknown command "open" for "rex"`,
  "Error: unknown flag: --interactive",
];

const isTooOld = ({ code, stderr }: Result) =>
  code !== 0 && TOO_OLD_SAYS.includes(firstLine(stderr));

// version: the Rex that's too old, null when it didn't say.
const tooOldMessage = (version: string | null) =>
  `This needs a newer Rex${version ? ` than ${version}` : ""}. Update Rex, and restart it if you already have.`;

// The rex command's own version, or null when it doesn't say.
const commandVersion = async (run: Run) =>
  firstLine((await run(["rex", "version"])).stdout).replace(/^rex /, "") || null;

// The oldest Rex Server whose terminals get the variables --env names, 0.1.0-preview.26 by Rex's
// changelog, as major, minor, patch and preview. An older server starts the program without
// them, even when a newer rex command passes the flag on.
const OLDEST = [0, 1, 0, 26] as const;

// A release comes after all its previews, so it sorts as the highest preview.
const RELEASE = Number.POSITIVE_INFINITY;

// Whether a version such as 0.1.0-preview.25 comes before OLDEST, or null when it isn't a
// version Rex gives, a release or a numbered preview.
function isBeforeOldest(version: string) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-preview\.(\d+))?$/.exec(version);
  if (!match) return null;
  const parts = [...match.slice(1, 4).map(Number), match[4] ? Number(match[4]) : RELEASE];
  for (const [at, oldest] of OLDEST.entries()) {
    if (parts[at] !== oldest) return (parts[at] ?? 0) < oldest;
  }
  return false;
}

const Status = z.object({ rex_version: z.string() });

// The running server's version, or null when it doesn't say. After the Rex app updates, its new
// rex command talks to the old server until Rex restarts, so the command's version can't tell.
// Asking never starts a server.
async function serverVersion(run: Run) {
  const { stdout } = await run(["rex", "--autostart=false", "server", "status", "--json"]);
  return readJson(Status, stdout)?.rex_version ?? null;
}

// What to tell someone whose Rex can't give a program a PATH of its own, which starting Claude
// needs, or null when it can. The running server's version decides. When the server doesn't
// say, the rex command's answer about --env does; asking for help with the flag opens nothing.
// Ask before each start, since Rex may have restarted.
export async function rexTooOld(run: Run) {
  const server = await serverVersion(run);
  const before = server === null ? null : isBeforeOldest(server);
  if (before !== null) return before ? tooOldMessage(server) : null;
  const asked = await run(["rex", "new", "--env", "PATH", "--help"]);
  return isTooOld(asked) ? tooOldMessage(await commandVersion(run)) : null;
}

// Passes on lines until the function it returns is called.
export type Follow = (onLine: (line: string) => void) => () => void;

// What `rex ARGS --json` prints, line by line. Without rex there are no lines, and a list still
// refreshes on its own.
const lines =
  (args: readonly string[]): Follow =>
  (onLine) => {
    const child = spawn("rex", [...args, "--json"], { stdio: ["ignore", "pipe", "ignore"] });
    child.on("error", () => {});
    createInterface({ input: child.stdout }).on("line", onLine);
    return () => child.kill();
  };

// Each event in this list's Rex session, as a line of JSON. Outside Rex there are none.
export const followRex: Follow = (onLine) => {
  const session = process.env.REX_BLOCK; // a block's ID also names its session
  return session ? lines(["events", "-s", session])(onLine) : () => {};
};

// Each event in this Rex session, as a line of JSON, or each of the server's own when session
// is null, such as a session being made or closed. Asking never starts Rex's server.
export const followEvents = (session: string | null): Follow =>
  lines(["--autostart=false", "events", ...(session ? ["-s", session] : [])]);

// Rex opens a link on the computer you're at, but only when its Remote Control setting is on.
export async function openUrl(run: Run, url: string) {
  try {
    await rexWith(run)("open", url);
  } catch (e) {
    if ((await run(["open", url])).code !== 0) throw e;
  }
}
