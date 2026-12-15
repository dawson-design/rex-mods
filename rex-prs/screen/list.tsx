// The list of PRs on one GitHub host.

import type { InputRenderable, KeyEvent, ScrollBoxRenderable } from "@opentui/core";
import { useKeyboard, useTerminalDimensions } from "@opentui/solid";
import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { Button } from "../../shared/screen/button.tsx";
import { Across, BOTTOM_LINE, COLOR, Label } from "../../shared/screen/parts.tsx";
import { createList, inPlaceOfList, type List, offersSignIn, type Services } from "../list.ts";
import { LIMIT } from "../pulls/feed.ts";
import { VIEWS } from "../pulls/list.ts";
import { withTilde } from "../settings.ts";
import type { ListState } from "../state.ts";
import { Footer } from "./footer.tsx";
import { Header } from "./header.tsx";
import { ICONS_FROM_COLUMNS, Row } from "./row.tsx";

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
        <Show when={list.state.found}>
          <FolderOffer list={list} home={props.services.home} />
        </Show>
        <Show when={list.state.offer === "asking" && !list.state.found}>
          <Offer list={list} />
        </Show>
        <Show when={list.state.signedOut !== null && !inPlaceOfList(list.state)}>
          <SignInOffer list={list} />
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
  // The question about a clone's folder hides the one about adding the list to Rex, and takes
  // its keys, until it's answered.
  const asking = (folder: () => void, rex: () => void) => {
    if (list.state.found) return folder;
    return list.state.offer === "asking" ? rex : null;
  };
  const actions = (): Readonly<Record<string, (() => void) | null>> => ({
    up: () => move(-1),
    down: () => move(1),
    left: () => list.showNext(-1),
    right: () => list.showNext(1),
    return:
      offersSignIn(list.state) && inPlaceOfList(list.state) ? list.signIn : withCurrent(list.open),
    l: offersSignIn(list.state) ? list.signIn : null,
    space: withCurrent(list.see),
    a: withCurrent(list.ack),
    c: withCurrent(list.agent),
    r: list.refresh,
    "/": () => search()?.focus(),
    s: switchAccount,
    y: asking(list.addFolder, list.addToRex),
    n: asking(list.skipFolder, list.notNow),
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

function FolderOffer(props: { list: List; home: string }) {
  const text = () => {
    const { found, agent } = props.list.state;
    if (!found) return "";
    const folder = withTilde(found.folder, props.home);
    return `Found ${found.item.repo} in ${folder}. Add ${folder} to your clone folders and start ${agent}?`;
  };
  return (
    <Across alignItems="center" gap={1} paddingX={1}>
      <Label content={text()} fg={COLOR.text} wrapMode="word" flexShrink={1} flexGrow={1} />
      <Button text="Add" extra="y" look="strong" press={props.list.addFolder} />
      <Button text="Not now" extra="n" press={props.list.skipFolder} />
    </Across>
  );
}

function SignInOffer(props: { list: List }) {
  const signingIn = () => props.list.state.signingIn;
  const text = () =>
    signingIn()
      ? "Finish signing in to GitHub in the new tab."
      : `Refresh failed: ${props.list.state.signedOut}`;
  return (
    <Across alignItems="center" gap={1} paddingX={1}>
      <Label
        content={text()}
        fg={signingIn() ? COLOR.text : COLOR.bad}
        wrapMode="word"
        flexShrink={1}
        flexGrow={1}
      />
      <Button
        text="Sign in"
        extra="l"
        look="strong"
        visible={!signingIn()}
        press={props.list.signIn}
      />
    </Across>
  );
}

type RowsProps = { list: List; host: string; boxRef: (box: ScrollBoxRenderable) => void };

function Rows(props: RowsProps) {
  const now = useClock();
  const size = useTerminalDimensions();
  const icons = () => size().width >= ICONS_FROM_COLUMNS;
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
        {(item) => <Row item={item} list={props.list} now={now()} icons={icons()} />}
      </For>
      <Show when={note(props.list, props.host)}>
        <Label
          content={note(props.list, props.host) ?? ""}
          marginX={2}
          marginY={1}
          wrapMode="word"
        />
      </Show>
      <Show when={offersSignIn(props.list.state) && inPlaceOfList(props.list.state)}>
        <box marginX={2} alignItems="flex-start">
          <Button text="Sign in" extra="enter" look="strong" press={props.list.signIn} />
        </box>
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
  if (feed.kind === "failed") return failure(feed.error, state);
  if (visible().length === 0) {
    return query.trim() ? `Nothing here matches "${query.trim()}".` : VIEWS[view].empty;
  }
  return feed.truncated ? `Each search lists its ${LIMIT} most recently updated items.` : null;
}

// Trying again can't help until gh is signed in, so a Sign in button follows in its place.
function failure(error: string, { signedOut, signingIn }: ListState) {
  if (signedOut === null) return `${error} Click Refresh to try again.`;
  return signingIn ? "Finish signing in to GitHub in the new tab." : error;
}
