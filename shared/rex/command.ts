// Rex's command line.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Failure, firstLine, type Result, type Run } from "../program.ts";

export const rexWith =
  (run: Run) =>
  async (...args: string[]) => {
    const result = await run(["rex", ...args]);
    if (result.code === 127) throw new Failure("This only works in a Rex terminal.");
    if (isTooOld(result)) throw new Failure(await tooOldMessage(run));
    if (result.code !== 0) throw new Failure(`Rex: ${firstLine(result.stderr || result.stdout)}`);
    return result.stdout;
  };

// What a rex command too old for these mods says about --env, the one flag they pass that it
// doesn't know. Any other unknown flag is a mistake in the call, not an old Rex, so Rex's own
// error shows.
const isTooOld = ({ code, stderr }: Result) =>
  code !== 0 && firstLine(stderr) === "Error: unknown flag: --env";

async function tooOldMessage(run: Run) {
  const version = firstLine((await run(["rex", "version"])).stdout).replace(/^rex /, "");
  const than = version ? ` than ${version}` : "";
  return `This needs a newer Rex${than}. Update Rex, and restart it if you already have.`;
}

// What to tell someone whose Rex can't give a program a PATH of its own, which starting Claude
// needs, or null when it can. Asking for help with the flag opens nothing.
export async function rexTooOld(run: Run) {
  const asked = await run(["rex", "new", "--env", "PATH", "--help"]);
  return isTooOld(asked) ? tooOldMessage(run) : null;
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
