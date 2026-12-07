// Starts the agent the settings choose on a PR in a Rex tab, or returns to its tab.

import type { Agent } from "../../shared/agents/agents.ts";
import { readTabs } from "../../shared/agents/tabs.ts";
import { Failure, firstLine, type Run } from "../../shared/program.ts";
import { rexTooOld, rexWith } from "../../shared/rex/command.ts";
import { ghOn } from "../pulls/github.ts";
import { type Pull, shortRepo } from "../pulls/pull.ts";
import {
  fetchArgs,
  NO_HOOKS,
  parseBranches,
  remoteRepo,
  reviewPrompt,
  reviewRefs,
} from "./review.ts";
import { revisePrompt } from "./revise.ts";
import { findTab, isAgentTab, tabName } from "./tab.ts";

// What openAgent needs from outside the list.
export type Launcher = Readonly<{
  run: Run;
  host: string;
  // The folders that hold the person's clones, read from the settings only when a clone is
  // needed, so a mistake there doesn't stop the list going back to an open tab.
  checkouts: () => readonly string[];
  // The agent the settings choose now, read when one starts. Throws a Failure when the settings
  // aren't valid.
  agent: () => Agent;
  which: (program: string) => string | null; // where a program is on PATH, or null
}>;

// Returns to the agent's tab for the PR, or with starts, opens one when there's none. Resolves with
// whether it did either. Without starts, a tab that has closed since the list looked opens
// nothing, so only a start the list checked can open a tab. The prompt quotes the PR's title,
// which someone else wrote, so --shell=none keeps every shell away from it. The agent gets the
// list's PATH with --env, which a Rex too old to pass on would drop, so that Rex gets a Failure
// instead. Throws a Failure that says why when the agent can't start or its tab can't be shown.
export async function openAgent(launcher: Launcher, item: Pull, starts: boolean) {
  const rex = rexWith(launcher.run);
  const open = findTab(await readTabs(launcher.run, ({ label }) => isAgentTab(label)), item);
  if (open) {
    await rex("window", "focus", open.id);
    return true;
  }
  if (!starts) return false;
  const agent = launcher.agent();
  const program = launcher.which(agent.program);
  if (!program) throw new Failure(`${agent.program} is not on PATH.`);
  const tooOld = await rexTooOld(launcher.run);
  if (tooOld) throw new Failure(tooOld);
  const checkout = await findCheckout(launcher, item.repo, agent.name);
  const prepare = item.reason === "opened" ? prepareRevision : prepareReview;
  const prompt = await prepare(launcher, item, checkout, agent.name);
  const tab = [tabName(item), "--cwd", checkout, "--shell=none", "--env", "PATH"];
  await rex("window", "new", ...tab, "--", program, ...agent.args(prompt, null));
  return true;
}

// Each repo's clone is at <folder>/<repo name>, with its origin on the host.
async function findCheckout(
  { run, host, checkouts: readCheckouts }: Launcher,
  repo: string,
  name: string,
) {
  const checkouts = readCheckouts();
  if (checkouts.length === 0) {
    throw new Failure(
      `${name} needs "checkouts" in ~/.config/rex-prs/settings.json: the folders that hold your clones, such as ["~/src"].`,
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

async function prepareRevision(launcher: Launcher, item: Pull, checkout: string, name: string) {
  const { head } = await findBranches(launcher, item);
  if (!head) throw new Failure(`The PR's branch has a name the list will not pass to ${name}.`);
  return revisePrompt({ ...item, head, checkout });
}
