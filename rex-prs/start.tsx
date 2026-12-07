// Puts the list on screen, or first a question about which GitHub account to show.

import type { CliRenderer } from "@opentui/core";
import { render } from "@opentui/solid";
import { createSignal, Match, Switch } from "solid-js";
import { readTabs, watchTabs } from "../shared/claude/tabs.ts";
import { type Run, runProgram } from "../shared/program.ts";
import { createAddon, keepChanges, updateAddon } from "../shared/rex/addon.ts";
import { type Follow, followRex, openUrl } from "../shared/rex/command.ts";
import { followTheme } from "../shared/screen/parts.tsx";
import { type Ask, chooseAccount, signInTo } from "./accounts.ts";
import { openClaude } from "./claude/launch.ts";
import { isClaudeTab } from "./claude/tab.ts";
import type { Services } from "./list.ts";
import { loadFeed } from "./pulls/github.ts";
import { marksFile } from "./pulls/marks.ts";
import { type Report, tabStatus } from "./rex/news.ts";
import { movedMessage, renamer } from "./rex/rename.ts";
import ADDON from "./rex/rex-prs.lua" with { type: "text" };
import { ListPage } from "./screen/list.tsx";
import { Question } from "./screen/question.tsx";
import type { Page } from "./state.ts";

type Options = Readonly<{
  renderer: CliRenderer;
  host: string | null; // the GitHub host in the settings, null when it hasn't been chosen
  saveHost: (host: string) => void;
  checkouts: () => readonly string[]; // the folders in the settings now, which can have changed
  home: string;
  claude: string | null;
  addable: boolean; // whether this is the installed program, running in Rex. Only that can be added to Rex.
  report: Report;
  run?: Run;
  follow?: Follow;
}>;

const MOD = { name: "rex-prs", label: "GitHub PRs", lua: ADDON };

// rex-prs.lua as each released version wrote it, which holds no changes of the person's to
// keep. Once a release ships a rex-prs.lua that isn't here, add a copy of it, byte for byte,
// as rex/rex-prs-<version>.lua. Up to 1.0.0, the list was github-prs, as rex/rename.ts says.
const SHIPPED: readonly string[] = [];

// Moves what github-prs added to Rex's config over to rex-prs, then brings rex-prs.lua up to
// date, after saving a copy when it has changes the list didn't make. Resolves with what to tell
// the person, or null.
async function updateMod(run: Run, rename: ReturnType<typeof renamer>) {
  const renamed = await rename();
  if (renamed.kind === "failed") throw renamed.error;
  const kept = await keepChanges(run, MOD, SHIPPED);
  await updateAddon(run, MOD);
  if (renamed.kind === "moved") return movedMessage(renamed.kept);
  const saved = `It had changes the list didn't make, so the old one is saved as ${kept}.`;
  return kept ? `rex-prs.lua in Rex's config was brought up to date. ${saved}` : null;
}

// The list's place in Rex's config. While github-prs's is there, the list counts as added, so it
// doesn't offer to add itself beside it.
function addonFor(run: Run) {
  const addon = createAddon(run, MOD);
  const rename = renamer(run, MOD);
  return {
    add: addon.add,
    isAdded: async () => (await rename()).kind !== "none" || addon.isAdded(),
    update: () => updateMod(run, rename),
  };
}

function servicesFor(host: string, options: Options): Services {
  const { run = runProgram, follow = followRex, checkouts, claude, home } = options;
  return {
    loadFeed: () => loadFeed(run, host),
    readTabs: () => readTabs(run, ({ label }) => isClaudeTab(label)),
    watchTabs: (changed) => watchTabs(follow, changed),
    openUrl: (url) => openUrl(run, url),
    openClaude: (item, starts) => openClaude({ run, host, checkouts, claude }, item, starts),
    openSignIn: () => signInTo(run, host),
    marks: marksFile(`${home}/.local/state/rex-prs/${host}.json`),
    report: options.report,
    addon: options.addable ? addonFor(run) : null,
  };
}

export async function start(options: Options) {
  const { renderer, saveHost, report, run = runProgram } = options;
  const [page, setPage] = createSignal<Page | null>(null); // null until gh says which accounts it has
  let answer: (option: number) => void = () => {};
  const ask: Ask = (text, choices) =>
    new Promise((resolve) => {
      answer = resolve;
      setPage({ kind: "question", text, options: choices });
    });

  async function choose(switching: boolean) {
    const { host, asked } = await chooseAccount(run, ask, switching);
    if (asked) saveHost(host);
    setPage({ kind: "list", host, canSwitch: asked });
  }

  function switchAccount() {
    setPage(null);
    report(tabStatus([]));
    void choose(true);
  }

  report(tabStatus([]));
  renderer.once("destroy", () => report({ state: "clear" }));
  const services = (host: string) => servicesFor(host, options);
  const pick = (option: number) => answer(option);
  await followTheme(renderer);
  await render(() => <App {...{ services, pick, switchAccount }} page={page()} />, renderer);
  if (options.host) setPage({ kind: "list", host: options.host, canSwitch: true });
  else void choose(false);
}

type AppProps = {
  page: Page | null;
  services: (host: string) => Services;
  pick: (option: number) => void;
  switchAccount: () => void;
};

type PageOf<Kind> = Extract<Page, { kind: Kind }>;

function App(props: AppProps) {
  const question = () => (props.page?.kind === "question" ? props.page : null);
  const list = () => (props.page?.kind === "list" ? props.page : null);
  return (
    <Switch>
      <Match when={question()} keyed>
        {({ text, options }: PageOf<"question">) => (
          <Question text={text} options={options} answer={props.pick} />
        )}
      </Match>
      <Match when={list()} keyed>
        {({ host, canSwitch }: PageOf<"list">) => (
          <ListPage
            services={props.services(host)}
            host={host}
            switchAccount={canSwitch ? props.switchAccount : null}
          />
        )}
      </Match>
    </Switch>
  );
}
