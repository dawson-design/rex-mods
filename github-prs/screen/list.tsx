// The list of PRs on one GitHub host.

import type { InputRenderable, KeyEvent, ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard } from "@opentui/solid";
import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import type { Agent } from "../agent/agents.ts";
import { NO_AGENT } from "../agent/launch.ts";
import { tabName } from "../agent/tab.ts";
import { createList, type List, type Services } from "../list.ts";
import { LIMIT } from "../pulls/feed.ts";
import { VIEWS } from "../pulls/list.ts";
import type { Panel } from "../state.ts";
import { Button } from "./button.tsx";
import { Footer } from "./footer.tsx";
import { Header } from "./header.tsx";
import { Across, BOTTOM_LINE, COLOR, Label } from "./parts.tsx";
import { Row } from "./row.tsx";

type ListPageProps = { services: Services; host: string; switchAccount: (() => void) | null };

export function ListPage(props: ListPageProps) {
  const list = createList(props.services);
  let search: InputRenderable | undefined;
  let rows: ScrollBoxRenderable | undefined;
  const reveal = () => list.state.current && rows?.scrollChildIntoView(list.state.current);
  onMount(list.refresh);
  useListKeys(list, { search: () => search, reveal, switchAccount: props.switchAccount });
  return (
    <box width="100%" height="100%" alignItems="center" backgroundColor={COLOR.background}>
      <box width="100%" maxWidth={124} flexGrow={1} paddingX={1}>
        <Header
          list={list}
          searchRef={(input) => {
            search = input;
          }}
        />
        <Show when={list.state.offer === "asking" && !list.state.panel}>
          <Offer list={list} />
        </Show>
        <Show when={list.state.panel}>
          {(panel: () => Panel) => <AgentPanel list={list} panel={panel()} />}
        </Show>
        <Rows
          list={list}
          host={props.host}
          boxRef={(box) => {
            rows = box;
          }}
        />
        <Footer list={list} host={props.host} switchAccount={props.switchAccount} />
      </box>
    </box>
  );
}

type Keys = {
  search: () => InputRenderable | undefined;
  reveal: () => void;
  switchAccount: (() => void) | null;
};

// The keys belong to the list alone, so typing in the search box can't ack a PR.
function useListKeys(list: List, { search, reveal, switchAccount }: Keys) {
  const withCurrent = (act: (item: ReturnType<List["visible"]>[number]) => void) => () => {
    const item = list.visible().find(({ id }) => id === list.state.current);
    if (item) act(item);
  };
  const move = (delta: number) => {
    list.move(delta);
    reveal();
  };
  const asking = (act: () => void) => (list.state.offer === "asking" ? act : null);
  const actions = (): Readonly<Record<string, (() => void) | null>> => ({
    up: () => move(-1),
    down: () => move(1),
    left: () => list.showNext(-1),
    right: () => list.showNext(1),
    return: withCurrent(list.open),
    space: withCurrent(list.see),
    a: withCurrent(list.ack),
    c: withCurrent(list.handOff),
    r: list.refresh,
    "/": () => search()?.focus(),
    s: switchAccount,
    y: asking(list.addToRex),
    n: asking(list.notNow),
    ",": list.openSettings,
    escape: list.state.panel && list.closePanel,
    ...agentKeys(list),
  });
  useKeyboard((event) => {
    const input = search();
    if (input?.focused) return searchKey(event, input, list);
    if (event.ctrl || event.meta || event.option) return;
    const act = actions()[event.name];
    if (!act) return;
    event.preventDefault();
    act();
  });
}

const agentKeys = (list: List) =>
  Object.fromEntries(
    (list.state.panel?.agents ?? []).map((agent, at) => [
      String(at + 1),
      () => list.pickAgent(agent),
    ]),
  );

function searchKey(event: KeyEvent, input: InputRenderable, list: List) {
  if (event.name !== "escape" && event.name !== "return") return;
  event.preventDefault();
  input.blur();
  if (event.name === "return") return;
  input.value = "";
  list.search("");
}

function Offer(props: { list: List }) {
  const text =
    "Add this list to Rex, so it's in the command palette and comes back after a restart?";
  return (
    <Across alignItems="center" gap={1} paddingX={1}>
      <Label content={text} fg={COLOR.text} wrapMode="word" flexShrink={1} flexGrow={1} />
      <Button text="Add" extra="y" look="strong" press={props.list.addToRex} />
      <Button text="Not now" extra="n" press={props.list.notNow} />
    </Across>
  );
}

function AgentPanel(props: { list: List; panel: Panel }) {
  const settings = () => props.panel.kind === "settings";
  const label = ({ name, selected }: Agent) => `${selected ? "✓" : " "} ${name}`;
  return (
    <box flexShrink={0} paddingX={1}>
      <Label content={panelText(props.panel)} fg={COLOR.text} wrapMode="word" />
      <Across flexWrap="wrap" columnGap={1}>
        <For each={props.panel.agents}>
          {(agent, at) => (
            <Button
              text={settings() ? label(agent) : agent.name}
              extra={String(at() + 1)}
              look={agent.selected || !settings() ? "strong" : "plain"}
              press={() => props.list.pickAgent(agent)}
            />
          )}
        </For>
        <Button text={settings() ? "Done" : "Cancel"} extra="esc" press={props.list.closePanel} />
      </Across>
    </box>
  );
}

function panelText(panel: Panel) {
  if (panel.kind === "handOff") return `${tabName(panel.item)} with which agent?`;
  if (panel.agents.length === 0) return NO_AGENT;
  return "Which agents do you use? If you select just one, it starts with one click.";
}

type RowsProps = { list: List; host: string; boxRef: (box: ScrollBoxRenderable) => void };

function Rows(props: RowsProps) {
  const now = useClock();
  let box: ScrollBoxRenderable | undefined;
  const { state } = props.list;
  createEffect(
    on([() => state.view, () => state.query], () => {
      if (box) box.scrollTop = 0;
    }),
  );
  return (
    <scrollbox
      ref={(created: ScrollBoxRenderable) => {
        box = created;
        props.boxRef(created);
      }}
      flexGrow={1}
      width="100%"
      border={["top"]}
      customBorderChars={BOTTOM_LINE}
      borderColor={COLOR.line}
      scrollbarOptions={{
        trackOptions: { backgroundColor: COLOR.background, foregroundColor: COLOR.line },
      }}
    >
      <For each={props.list.visible()}>
        {(item) => <Row item={item} list={props.list} now={now()} />}
      </For>
      <Show when={note(props.list, props.host)}>
        <Label
          content={note(props.list, props.host) ?? ""}
          marginX={2}
          marginY={1}
          wrapMode="word"
        />
      </Show>
    </scrollbox>
  );
}

// Keeps the times on the rows right between refreshes.
function useClock() {
  const [now, setNow] = createSignal(Date.now());
  const timer = setInterval(() => setNow(Date.now()), 60 * 1000);
  onCleanup(() => clearInterval(timer));
  return now;
}

function note({ state, visible }: List, host: string) {
  const { feed, query, view } = state;
  if (feed.kind === "loading") return `Loading from ${host}…`;
  if (feed.kind === "failed") return `${feed.error} Click Refresh to try again.`;
  if (visible().length === 0) {
    return query.trim() ? `Nothing here matches "${query.trim()}".` : VIEWS[view].empty;
  }
  return feed.truncated ? `Each search lists its ${LIMIT} most recently updated items.` : null;
}
