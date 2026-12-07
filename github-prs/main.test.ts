// Runs the program as a shell would, for what it answers before the list starts.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const USAGE = `github-prs lists your open GitHub PRs and the ones waiting for your review, in a Rex tab.

github-prs              open the list
github-prs --help | -h  print the usage, exit 0
github-prs --version    print "github-prs dev", exit 0
anything else           the usage on stderr, exit 2
`;
const SLOW = 20_000; // each test starts Bun

let home: string;

// Outside Rex, with settings the list can't use, which it reads first when it starts.
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "github-prs-home-"));
  mkdirSync(join(home, ".config/github-prs"), { recursive: true });
  writeFileSync(join(home, ".config/github-prs/settings.json"), '{ "host": "not a host" }');
});
afterEach(() => rmSync(home, { recursive: true }));

async function shell(...args: string[]) {
  const child = Bun.spawn([process.execPath, "main.tsx", ...args], {
    cwd: import.meta.dir,
    env: { PATH: process.env.PATH ?? "", HOME: home },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: SLOW,
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, code };
}

describe("the command line", () => {
  it(
    "prints the version, and only that",
    async () => {
      expect(await shell("--version")).toEqual({ stdout: "github-prs dev\n", stderr: "", code: 0 });
    },
    SLOW,
  );

  it.each(["--help", "-h"])(
    "prints the usage, and only that, for %s",
    async (flag) => {
      expect(await shell(flag)).toEqual({ stdout: USAGE, stderr: "", code: 0 });
    },
    SLOW,
  );

  it.each([[["--verbose"]], [["help"]], [["--version", "--help"]]])(
    "prints the usage on stderr for anything else: %j",
    async (args) => {
      expect(await shell(...args)).toEqual({ stdout: "", stderr: USAGE, code: 2 });
    },
    SLOW,
  );

  it(
    "starts the list with no arguments, which first says what's wrong with the settings",
    async () => {
      const { stderr, code } = await shell();
      expect(code).toBe(1);
      expect(stderr).toContain(`"host" must be a host name`);
    },
    SLOW,
  );
});
