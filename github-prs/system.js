// Everything outside this program: gh, git, and Rex's CLI, which opens tabs and loads Rex's config.

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import ADDON from "./github-prs.lua" with { type: "text" };
import { FEED_QUERIES, FeedError, ghFailure, parseFeed, shortRepo } from "./logic/feed.js";
import { ReviewError, fetchArgs, findReviewTab, isReviewTab, parseBranches, remoteRepo, reviewPrompt, reviewRefs, reviewTabName } from "./logic/review.js";
import { revisePrompt } from "./logic/revise.js";
import { parseAccounts } from "./logic/settings.js";

const firstLine = (text) => text.trim().split("\n")[0];
const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"];

// A program that isn't there gives code 127, as it would in a shell.
export async function runProgram(argv, { cwd, env } = {}) {
  let child;
  try {
    child = Bun.spawn(argv, { cwd, env: { ...process.env, ...env }, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
    return { code: 127, stdout: "", stderr: `${argv[0]} is not on PATH.` };
  }
  const [stdout, stderr, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited]);
  return { code, stdout, stderr };
}

// Passes on each event in this list's Rex session, as a line of JSON, until the function it
// returns is called. Outside Rex there are none.
export function followRex(onLine) {
  const session = process.env.REX_BLOCK; // a block's ID also names its session
  if (!session) return () => {};
  const child = spawn("rex", ["events", "-s", session, "--json"], { stdio: ["ignore", "pipe", "ignore"] });
  child.on("error", () => {}); // without rex, the list still refreshes
  createInterface({ input: child.stdout }).on("line", onLine);
  return () => child.kill();
}

const rexCommand = (run) => async (...args) => {
  const result = await run(["rex", ...args]);
  if (result.code === 127) throw new ReviewError("This only works in a Rex terminal.");
  if (result.code !== 0) throw new ReviewError(`Rex: ${firstLine(result.stderr || result.stdout)}`);
  return result.stdout;
};

// What the list needs before it has an account, and to add itself to Rex.
export function createSetup({ run }) {
  const rex = rexCommand(run);
  const LOAD_ADDON = `require("github-prs")`;

  // Rex prints this even when the config has mistakes. null when there's no answer.
  async function configPath() {
    const { stdout } = await run(["rex", "config", "check", "--json"]);
    try { return JSON.parse(stdout).path; } catch { return null; }
  }

  return {
    async accounts() {
      const result = await run(["gh", "auth", "status", "--json", "hosts"]);
      if (result.code !== 0) throw new FeedError(ghFailure(result, "GitHub"));
      return parseAccounts(result.stdout);
    },

    // Ends when the tab closes, whether or not the person signed in.
    async signIn() {
      const tab = JSON.parse(await rex("window", "new", "Sign in to GitHub", "--interactive", "--json", "--", "gh", "auth", "login"));
      await run(["rex", "wait", tab.window_id]);
    },

    // When Rex doesn't say where its config is, the list can't be added, so it isn't offered.
    async isAdded() {
      const init = await configPath();
      return init === null || (existsSync(init) && readFileSync(init, "utf8").split("\n").some((line) => line.trim() === LOAD_ADDON));
    },

    // The line goes first in init.lua, where it's valid whatever the file ends with. If Rex
    // can't load the result, init.lua goes back to what it was.
    async add() {
      const init = await configPath();
      const addon = join(dirname(init), "github-prs.lua");
      const before = existsSync(init) ? readFileSync(init, "utf8") : null;
      const save = (path, text) => {
        try { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); }
        catch (e) { throw new ReviewError(`${path} can't be changed (${e.code}).`); }
      };
      save(addon, ADDON);
      await rex("config", "check", addon);
      save(init, `${LOAD_ADDON}\n${before ?? ""}`);
      try { await rex("config", "reload"); }
      catch (e) {
        if (before === null) rmSync(init); else save(init, before);
        await run(["rex", "config", "reload"]);
        throw e;
      }
      await run(["rex", "window", "rename", "GitHub PRs"]); // so the command palette goes to this list, if it can
    },
  };
}

export function createSystem({ host, checkouts, claude, run = runProgram, follow = followRex }) {
  const rex = rexCommand(run);
  const gh = (...args) => run(["gh", ...args], { env: { GH_HOST: host } });

  async function git(cwd, ...args) {
    const result = await run(["git", ...args], { cwd });
    if (result.code !== 0) throw new ReviewError(`git failed: ${firstLine(result.stderr)}`);
    return result.stdout;
  }

  // Each repo's clone is at <folder>/<repo name>, with its origin on the host.
  async function findCheckout(repo) {
    if (checkouts.length === 0) throw new ReviewError(`Claude needs "checkouts" in ~/.config/github-prs/settings.json: the folders that hold your clones, such as ["~/src"].`);
    for (const root of checkouts) {
      const path = `${root}/${shortRepo(repo)}`;
      const origin = await run(["git", "-C", path, ...NO_HOOKS, "remote", "get-url", "origin"]);
      if (origin.code === 0 && remoteRepo(origin.stdout, host) === repo) return path;
    }
    throw new ReviewError(`No clone of ${repo} with its origin on ${host} in ${checkouts.join(", ")}.`);
  }

  async function findBranches({ repo, number }) {
    const view = await gh("pr", "view", String(number), "--repo", repo, "--json", "baseRefName,headRefName");
    if (view.code !== 0) throw new ReviewError(ghFailure(view, host));
    return parseBranches(view.stdout);
  }

  async function prepareReview(item) {
    const checkout = await findCheckout(item.repo);
    const { base, head } = await findBranches(item);
    const refs = reviewRefs(item.number, Date.now().toString(36));
    await git(checkout, ...fetchArgs(item.number, base, refs));
    return { folder: checkout, prompt: reviewPrompt({ ...item, base, head, checkout, refs }) };
  }

  async function prepareRevision(item) {
    const checkout = await findCheckout(item.repo);
    const { head } = await findBranches(item);
    if (!head) throw new ReviewError("The PR's branch has a name the list will not pass to Claude.");
    return { folder: checkout, prompt: revisePrompt({ ...item, head, checkout }) };
  }

  // Outside Rex there are no tabs. claude: what Claude says it's doing in a tab this list opened.
  async function tabs() {
    const result = await run(["rex", "window", "ls", "--json"]);
    const open = result.code === 0 ? (JSON.parse(result.stdout).windows ?? []) : [];
    return Promise.all(open.map(async (tab) => ({ ...tab, claude: isReviewTab(tab) ? await claudeState(tab) : null })));
  }

  // The tab may have been split, so Claude can be in any of its blocks.
  async function claudeState({ layers }) {
    const blocks = layers.flatMap((layer) => layer.blocks);
    const results = await Promise.all(blocks.map(({ block_id }) => run(["rex", "block", "call", "-b", block_id, "program_status"])));
    const records = results.flatMap(({ code, stdout }) => (code === 0 ? JSON.parse(stdout).records : []));
    return records.find((record) => !record.id && record.effective_app === "claude-code")?.state ?? null;
  }

  // Claude reports every step it takes, so a report counts only when its state is new.
  function watchTabs(changed) {
    const states = new Map(); // by block
    return follow((line) => {
      const { type, payload } = JSON.parse(line).payload?.event ?? {};
      if (type === "session_view_changed") return changed();
      if (type !== "block_event" || !payload.name.startsWith("program_status_") || payload.payload.id) return;
      const state = payload.payload.record?.state;
      if (states.get(payload.block_id) === state) return;
      states.set(payload.block_id, state);
      changed();
    });
  }

  return {
    host,
    tabs,
    watchTabs,

    async loadFeed() {
      const results = await Promise.all(FEED_QUERIES.map((query) => gh("api", "graphql", "-f", `query=${query}`)));
      const failure = results.find((r) => r.code !== 0);
      if (failure) throw new FeedError(ghFailure(failure, host));
      return parseFeed(results.map((r) => r.stdout), host);
    },

    // Rex opens a link on the computer you're at, but only when its Remote Control setting is on.
    async openUrl(url) {
      try { await rex("open", url); }
      catch (e) { if ((await run(["open", url])).code !== 0) throw e; }
    },

    // Returns to Claude's tab for this PR, or starts one. The prompt quotes the PR's title,
    // which someone else wrote, so --shell=none keeps every shell away from it.
    async openClaude(item) {
      const open = findReviewTab(await tabs(), item);
      if (open) return rex("window", "focus", open);
      if (!claude) throw new ReviewError("claude is not on PATH.");
      const { folder, prompt } = await (item.reason === "opened" ? prepareRevision : prepareReview)(item);
      return rex("window", "new", reviewTabName(item), "--cwd", folder, "--shell=none", "--env", "PATH", "--", claude, prompt);
    },
  };
}
