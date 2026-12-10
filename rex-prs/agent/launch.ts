// Starts the agent the settings choose on a PR in a Rex tab, or returns to its tab.

import type { Agent } from "../../shared/agents/agents.ts";
import { readTabs } from "../../shared/agents/tabs.ts";
import { Failure, firstLine, type Run } from "../../shared/program.ts";
import { rexTooOld, rexWith } from "../../shared/rex/command.ts";
import { ghOn } from "../pulls/github.ts";
import { type Pull, shortRepo } from "../pulls/pull.ts";
import { type Clone, isClone, SEARCH_DEPTH, searchHome } from "./clones.ts";
import { fetchArgs, parseBranches, reviewPrompt, reviewRefs } from "./review.ts";
import { revisePrompt } from "./revise.ts";
import { showTab } from "./show.ts";
import { findTab, isAgentTab, tabName } from "./tab.ts";

// What came of asking for the agent on a PR. shown: its tab is on screen, new or not. closed: the
// tab had closed and nothing was started. found: nothing started, because the PR's clone is in
// none of the settings' folders, and the list asks whether to add the one that holds it.
export type Launch =
  | Readonly<{ kind: "shown" }>
  | Readonly<{ kind: "closed" }>
  | Readonly<{ kind: "found"; clone: Clone }>;

// What openAgent needs from outside the list.
export type Launcher = Readonly<{
  run: Run;
  host: string;
  home: string; // searched for a clone that isn't in any of the checkouts folders
  // The folders that hold the person's clones, read from the settings only when a clone is
  // needed, so a mistake there doesn't stop the list going back to an open tab.
  checkouts: () => readonly string[];
  // The agent the settings choose now, read when one starts. Throws a Failure when the settings
  // aren't valid.
  agent: () => Agent;
  which: (program: string) => string | null; // where a program is on PATH, or null
}>;

// Returns to the agent's tab for the PR, or with starts, opens one when there's none. Resolves with
// what came of it. Without starts, a tab that has closed since the list looked opens nothing, so
// only a start the list checked can open a tab. A clone outside the checkouts folders starts
// nothing until the person agrees to add its folder. The prompt quotes the PR's title,
// which someone else wrote, so --shell=none keeps every shell away from it. The agent gets the
// list's PATH with --env, which a Rex too old to pass on would drop, so that Rex gets a Failure
// instead. Throws a Failure that says why when the agent can't start or its tab can't be shown.
export async function openAgent(launcher: Launcher, item: Pull, starts: boolean): Promise<Launch> {
  const rex = rexWith(launcher.run);
  const open = findTab(await readTabs(launcher.run, ({ label }) => isAgentTab(label)), item);
  if (open) {
    await showTab(launcher.run, open);
    return { kind: "shown" };
  }
  if (!starts) return { kind: "closed" };
  const agent = launcher.agent();
  const program = launcher.which(agent.program);
  if (!program) throw new Failure(`${agent.program} is not on PATH.`);
  const tooOld = await rexTooOld(launcher.run);
  if (tooOld) throw new Failure(tooOld);
  const checkout = await findCheckout(launcher, item.repo);
  if (checkout.kind === "found") return checkout;
  const prepare = item.reason === "opened" ? prepareRevision : prepareReview;
  const prompt = await prepare(launcher, item, checkout.path, agent.name);
  const tab = [tabName(item), "--cwd", checkout.path, "--shell=none", "--env", "PATH"];
  await rex("window", "new", ...tab, "--", program, ...agent.args(prompt, null));
  return { kind: "shown" };
}

// Where the PR's clone is: listed, at <folder>/<repo name> in a checkouts folder, or found
// elsewhere in the home folder.
type Checkout = Readonly<{ kind: "listed"; path: string }> | Extract<Launch, { kind: "found" }>;

async function findCheckout(launcher: Launcher, repo: string): Promise<Checkout> {
  const checkouts = launcher.checkouts();
  for (const folder of checkouts) {
    const path = `${folder}/${shortRepo(repo)}`;
    if (await isClone(launcher, path, repo)) return { kind: "listed", path };
  }
  const clone = await searchHome(launcher, repo);
  if (clone) return { kind: "found", clone };
  const home = `your home folder up to ${SEARCH_DEPTH} levels down`;
  const where = checkouts.length > 0 ? `${checkouts.join(", ")}, or in ${home}` : home;
  throw new Failure(`No clone of ${repo} with its origin on ${launcher.host} in ${where}.`);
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
