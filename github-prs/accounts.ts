// Settles which GitHub account the list shows, and asks only when gh doesn't settle it.

import { z } from "zod";
import { explain, Failure, firstLine, type Run, readJson } from "../shared/program.ts";
import { rexWith } from "../shared/rex/command.ts";
import { findAccounts } from "./pulls/github.ts";

// Resolves with the position of the option the person picks.
export type Ask = (text: string, options: readonly string[]) => Promise<number>;
type Choice = Readonly<{ host: string; asked: boolean }>;

export async function chooseAccount(run: Run, ask: Ask, switching: boolean): Promise<Choice> {
  for (;;) {
    try {
      const accounts = await findAccounts(run);
      const [first, ...others] = accounts;
      if (first && others.length === 0 && !switching) return { host: first.host, asked: false };
      if (first) {
        const options = accounts.map(({ host, login }) => `${host} (${login})`);
        const picked = accounts[await ask("Which GitHub account should the list show?", options)];
        return { host: (picked ?? first).host, asked: true };
      }
      await signIn(run, ask);
    } catch (e) {
      await ask(explain(e), ["Try again"]);
    }
  }
}

const Opened = z.object({ window_id: z.string() });
const SIGN_IN_TAB = ["Sign in to GitHub", "--interactive", "--json", "--"];

// The tab's shell may not find gh, or the git it calls, so gh gets the list's own PATH. env
// sets it on every Rex, and Rex 0.1.0-preview.25 has no --env. A list with no PATH leaves the
// shell's alone, since an empty one would find nothing.
const ghLogin = (path: string | undefined, host: string | null) => [
  ...(path ? ["/usr/bin/env", `PATH=${path}`] : []),
  ...["gh", "auth", "login"],
  ...(host ? ["--hostname", host] : []),
];

// rex wait's answer for a tab that closed before the wait began: not found.
const CLOSED_ALREADY = 3;

// Opens gh's sign-in in a new tab, to host or to whichever host the person picks when it's
// null. Ends when the tab closes, whether or not the person signed in. Throws a Failure that
// says why when Rex can't open the tab, or can't wait for it to close.
export async function signInTo(run: Run, host: string | null) {
  const login = ghLogin(process.env.PATH, host);
  const tab = readJson(Opened, await rexWith(run)("window", "new", ...SIGN_IN_TAB, ...login));
  if (!tab) throw new Failure("Rex didn't say which tab it opened.");
  const { code, stdout, stderr } = await run(["rex", "wait", tab.window_id]);
  if (code === 0 || code === CLOSED_ALREADY) return;
  const said = firstLine(stderr || stdout);
  throw new Failure(said ? `Rex: ${said}` : `rex wait exited with code ${code}.`);
}

async function signIn(run: Run, ask: Ask) {
  await ask("Sign in to GitHub to see your PRs.", ["Sign in"]);
  void ask("Finish signing in to GitHub in the new tab.", []);
  await signInTo(run, null);
}
