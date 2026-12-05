// Puts the list on screen, or first a question about which GitHub account to show.

import type { CliRenderer } from "@opentui/core";
import { render } from "@opentui/solid";
import { createSignal, Match, Switch } from "solid-js";
import { type Ask, chooseAccount } from "./accounts.ts";
import { type Agents, createAgents, type Which } from "./agent/agents.ts";
import { openAgent } from "./agent/launch.ts";
import { readTabs, watchTabs } from "./agent/tabs.ts";
import type { Services } from "./list.ts";
import { type Run, runProgram } from "./program.ts";
import { loadFeed } from "./pulls/github.ts";
import { marksFile } from "./pulls/marks.ts";
import { createAddon } from "./rex/addon.ts";
import { type Follow, followRex, openUrl } from "./rex/command.ts";
import { type Report, tabStatus } from "./rex/news.ts";
import { ListPage } from "./screen/list.tsx";
import { Question } from "./screen/question.tsx";
import type { Settings } from "./settings.ts";
import type { Page } from "./state.ts";

type Options = Readonly<{
  renderer: CliRenderer;
  settings: Settings;
  save: (changes: Partial<Settings>) => void;
  home: string;
  which: Which;
  addable: boolean; // whether this is the installed program, running in Rex. Only that can be added to Rex.
  report: Report;
  run?: Run;
  follow?: Follow;
}>;

function servicesFor(host: string, agents: Agents, options: Options): Services {
  const { run = runProgram, follow = followRex, settings, which, home } = options;
  const launcher = { run, host, checkouts: settings.checkouts, which };
  return {
    loadFeed: () => loadFeed(run, host),
    readTabs: () => readTabs(run),
    watchTabs: (changed) => watchTabs(follow, changed),
    openUrl: (url) => openUrl(run, url),
    openAgent: (item, agent) => openAgent(launcher, item, agent),
    agents,
    marks: marksFile(`${home}/.local/state/github-prs/${host}.json`),
    report: options.report,
    addon: options.addable ? createAddon(run) : null,
  };
}

export async function start(options: Options) {
  const { renderer, settings, save, which, report, run = runProgram } = options;
  const [page, setPage] = createSignal<Page | null>(null); // null until gh says which accounts it has
  let answer: (option: number) => void = () => {};
  const ask: Ask = (text, choices) =>
    new Promise((resolve) => {
      answer = resolve;
      setPage({ kind: "question", text, options: choices });
    });

  async function choose(switching: boolean) {
    const { host, asked } = await chooseAccount(run, ask, switching);
    if (asked) save({ host });
    setPage({ kind: "list", host, canSwitch: asked });
  }

  function switchAccount() {
    setPage(null);
    report(tabStatus([]));
    void choose(true);
  }

  report(tabStatus([]));
  renderer.once("destroy", () => report({ state: "clear" }));
  const agents = createAgents(settings.agents, which, (chosen) => save({ agents: [...chosen] }));
  const services = (host: string) => servicesFor(host, agents, options);
  const pick = (option: number) => answer(option);
  await render(() => <App {...{ services, pick, switchAccount }} page={page()} />, renderer);
  if (settings.host) setPage({ kind: "list", host: settings.host, canSwitch: true });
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
