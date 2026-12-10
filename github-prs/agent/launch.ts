// Starts a coding agent on a PR in a Rex tab, or returns to its tab.

import { Failure, firstLine, type Run } from "../program.ts";
import { ghOn } from "../pulls/github.ts";
import { type Pull, shortRepo } from "../pulls/pull.ts";
import { rexWith } from "../rex/command.ts";
import type { Agent, Which } from "./agents.ts";
import {
  fetchArgs,
  NO_HOOKS,
  parseBranches,
  remoteRepo,
  reviewPrompt,
  reviewRefs,
} from "./review.ts";
import { revisePrompt } from "./revise.ts";
import { findTab, tabName } from "./tab.ts";
import { readTabs } from "./tabs.ts";

export type Launcher = Readonly<{
  run: Run;
  host: string;
  checkouts: readonly string[]; // the folders that hold the person's clones
  which: Which;
}>;

export const NO_AGENT = `No coding agent was found. Install one, or add yours to ~/.config/github-prs/settings.json, such as "agents": [{ "command": ["my-agent"] }].`;

// The prompt quotes the PR's title, which someone else wrote, so --shell=none keeps every
// shell away from it.
export async function openAgent(launcher: Launcher, item: Pull, agent?: Agent) {
  const rex = rexWith(launcher.run);
  const open = findTab(await readTabs(launcher.run), item);
  if (open) return rex("window", "focus", open.id);
  if (!agent) throw new Failure(NO_AGENT);
  const [name, ...args] = agent.command;
  const program = launcher.which(name);
  if (!program) throw new Failure(`${name} is not on PATH.`);
  const checkout = await findCheckout(launcher, item.repo);
  const prepare = item.reason === "opened" ? prepareRevision : prepareReview;
  const prompt = await prepare(launcher, item, checkout);
  const tab = [tabName(item), "--cwd", checkout, "--shell=none", "--env", "PATH"];
  return rex("window", "new", ...tab, "--", program, ...args, prompt);
}

// Each repo's clone is at <folder>/<repo name>, with its origin on the host.
async function findCheckout({ run, host, checkouts }: Launcher, repo: string) {
  if (checkouts.length === 0) {
    throw new Failure(
      `Your agent needs "checkouts" in ~/.config/github-prs/settings.json: the folders that hold your clones, such as ["~/src"].`,
    );
  }
  for (const folder of checkouts) {
    const path = `${folder}/${shortRepo(repo)}`;
    const origin = await run(["git", "-C", path, ...NO_HOOKS, "remote", "get-url", "origin"]);
    if (origin.code === 0 && remoteRepo(origin.stdout, host) === repo) return path;
  }
  throw new Failure(`No clone of ${repo} with its origin on ${host} in ${checkouts.join(", ")}.`);
}

async function findBranches({ run, host }: Launcher, { repo, number }: Pull) {
  const fields = "baseRefName,headRefName";
  const gh = ghOn(run, host);
  return parseBranches(await gh("pr", "view", String(number), "--repo", repo, "--json", fields));
}

async function prepareReview(launcher: Launcher, item: Pull, checkout: string) {
  const branches = await findBranches(launcher, item);
  const refs = reviewRefs(item.number, Date.now().toString(36));
  const fetch = ["git", ...fetchArgs(item.number, branches.base, refs)];
  const result = await launcher.run(fetch, { cwd: checkout });
  if (result.code !== 0) throw new Failure(`git failed: ${firstLine(result.stderr)}`);
  return reviewPrompt({ ...item, ...branches, checkout, refs });
}

async function prepareRevision(launcher: Launcher, item: Pull, checkout: string) {
  const { head } = await findBranches(launcher, item);
  if (!head) throw new Failure("The PR's branch has a name the list will not pass to an agent.");
  return revisePrompt({ ...item, head, checkout });
}
