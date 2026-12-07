// What the list asks gh: which accounts it has, and the PRs on one host.

import { z } from "zod";
import { Failure, firstLine, type Result, type Run, readJson } from "../../shared/program.ts";
import { FEED_QUERIES, type Loaded, parseFeed } from "./feed.ts";

// GitHub's rate limit for calls without a token, which is shared by everyone at one address.
// gh makes such calls when it lists an account it has no usable token for.
const ANONYMOUS_LIMIT = /authenticated requests get a higher rate limit/i;
const SIGNED_OUT = /auth login|HTTP 401|bad credentials/i;

// gh has no usable sign-in for the host, which signing in again fixes.
export class SignedOut extends Failure {}

// Why gh failed, as the list says it. host: the GitHub host gh was asked about, or null when it
// was asked about every host, so signing in names none.
export function ghFailure({ code, stdout, stderr }: Result, host: string | null): Failure {
  const text = `${stderr}\n${stdout}`.trim();
  if (code === 127) return new Failure("gh is not installed or not on PATH.");
  if (ANONYMOUS_LIMIT.test(text) || SIGNED_OUT.test(text)) {
    return new SignedOut(
      host
        ? `gh is not signed in to ${host}. Run: gh auth login --hostname ${host}`
        : "gh is not signed in to GitHub. Run: gh auth login",
    );
  }
  if (/rate limit/i.test(text)) {
    return new Failure("GitHub's rate limit was reached. Try again in a few minutes.");
  }
  return new Failure(firstLine(text) || `gh exited with code ${code}.`);
}

export const ghOn =
  (run: Run, host: string) =>
  async (...args: string[]) => {
    const result = await run(["gh", ...args], { env: { GH_HOST: host } });
    if (result.code !== 0) throw ghFailure(result, host);
    return result.stdout;
  };

export async function loadFeed(run: Run, host: string): Promise<Loaded> {
  const gh = ghOn(run, host);
  const outputs = FEED_QUERIES.map((query) => gh("api", "graphql", "-f", `query=${query}`));
  return parseFeed(await Promise.all(outputs), host);
}

export type Account = Readonly<{ host: string; login: string }>;

// error: why gh's check of the account failed, if it did.
const User = z.object({ login: z.string(), active: z.boolean(), error: z.string().nullish() });
const Accounts = z.object({ hosts: z.record(z.string(), z.array(User)) });

// An account whose check failed still counts, because that also happens offline, unless
// GitHub turned its token down. Then it needs signing in again, as when gh has no token for it.
const usable = ({ active, error }: z.infer<typeof User>) => active && !/HTTP 401/.test(error ?? "");

// The account gh uses on each host.
export async function findAccounts(run: Run): Promise<Account[]> {
  const result = await run(["gh", "auth", "status", "--json", "hosts"]);
  if (result.code !== 0) throw ghFailure(result, null);
  const accounts = readJson(Accounts, result.stdout);
  if (!accounts) throw new Failure("gh printed accounts this list can't read.");
  return Object.entries(accounts.hosts).flatMap(([host, users]) =>
    users.filter(usable).map(({ login }) => ({ host, login })),
  );
}
