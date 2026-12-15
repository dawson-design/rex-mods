// The list of bots.

import type { ScrollBoxRenderable } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { type Accessor, For, type ParentProps, Show } from "solid-js";
import { Button } from "../../shared/screen/button.tsx";
import { Across, BOTTOM_LINE, COLOR, Label } from "../../shared/screen/parts.tsx";
import { type Look, SignalIcon } from "../../shared/screen/signals/SignalIcon.tsx";
import { SHADE, STRIPE } from "../../shared/screen/stripe.ts";
import type { Theme } from "../../shared/screen/theme.ts";
import type { BotColor, BotFile } from "../bot.ts";
import { type Checked, type Doing, whyNotStarted } from "../check.ts";
import type { List } from "../list.ts";
import { nextRun } from "../schedule.ts";
import { scheduleShown, when } from "../words.ts";
import { colorFor } from "./colors.ts";
import { createCurrent, EXAMPLE, Footer, rowOf, useListKeys } from "./keys.tsx";

// The whole screen: the header, the offer to add bots to Rex, what's wrong, and a row for each
// bot, or the example when there are none.
export function BotsPage(props: { list: List }) {
  const { list } = props;
  const files = () => list.checked()?.files ?? [];
  const showsExample = () => Boolean(list.checked()) && files().length === 0;
  const { current, move, point } = createCurrent(() =>
    showsExample() ? [EXAMPLE] : files().map(({ file }) => file),
  );
  // One width listener for the whole list: one per row trips Node's warning about too many.
  const size = useTerminalDimensions();
  const icons = () => size().width >= ICONS_FROM_COLUMNS;
  let rows: ScrollBoxRenderable | undefined;
  useListKeys(
    list,
    () => rowOf(files(), current()),
    (delta) => {
      move(delta);
      const id = current();
      if (id) rows?.scrollChildIntoView(id);
    },
  );
  return (
    <box width="100%" height="100%" alignItems="center">
      <box width="100%" maxWidth={124} flexGrow={1} padding={1}>
        <Header list={list} />
        <Show when={list.offering()}>
          <Offer list={list} />
        </Show>
        {/* As tall as its lines, so the rows below can't squeeze out the last one. */}
        <Show when={list.error()}>
          <Label
            content={list.error() ?? ""}
            fg={COLOR.bad}
            wrapMode="word"
            paddingX={2}
            flexShrink={0}
          />
        </Show>
        <scrollbox
          ref={(created: ScrollBoxRenderable) => {
            rows = created;
          }}
          flexGrow={1}
          width="100%"
          scrollbarOptions={{
            trackOptions: { backgroundColor: "transparent", foregroundColor: COLOR.line },
          }}
        >
          <For each={files()}>
            {(file) => (
              <Row
                id={file.file}
                current={current() === file.file}
                point={point}
                icons={icons()}
                actions={actions(list, file)}
                look={lookOf(file, list.checked(), list.activity().get(file.file))}
                color={file.ok ? file.bot.color : "auto"}
              >
                {file.ok ? (
                  <Bot {...file} checked={list.checked()} doing={list.activity().get(file.file)} />
                ) : (
                  <Broken {...file} />
                )}
                <WhyNotStarted file={file} checked={list.checked()} />
              </Row>
            )}
          </For>
          <Show when={showsExample()}>
            <Row
              id={EXAMPLE}
              current={current() === EXAMPLE}
              point={point}
              icons={icons()}
              actions={[{ text: "Add", press: list.addExample }]}
            >
              <Example settingsThere={list.settingsThere()} />
            </Row>
          </Show>
        </scrollbox>
        <Footer list={list} row={rowOf(files(), current())} />
      </box>
    </box>
  );
}

// Each line fits beside the button at 80 columns, so none breaks in the middle of a command. In
// a narrower pane they wrap, so what Claude may run without asking is all there before you add it.
// settingsThere: Claude's settings are in the bots' folder already, and adding the example keeps
// them, so it can't let Claude run gh without asking.
const Example = (props: { settingsThere: boolean }) => (
  <>
    <Label content="No bots yet. Here's one to start with:" wrapMode="word" />
    <Across gap={2}>
      <Label content="Check GitHub" fg={COLOR.text} />
      <Label content="Weekdays at 09:00, 13:00" />
    </Across>
    <Label content="Lists what's waiting for you on GitHub." wrapMode="word" />
    <Show
      when={!props.settingsThere}
      fallback={
        <Label
          content="Claude's settings in ~/.config/rex-bots are already there, so they stay as they are, and Claude may ask before it runs gh."
          wrapMode="word"
        />
      }
    >
      <Label content="Adding it lets Claude in ~/.config/rex-bots run" wrapMode="word" />
      <Label content="gh search prs and gh pr view without asking." wrapMode="word" />
    </Show>
  </>
);

const Header = (props: { list: List }) => (
  <Across justifyContent="space-between" alignItems="center" paddingX={2}>
    <Label
      content={
        props.list.running()
          ? "Bots start while the Rex app is open."
          : "Bots start while this list and the Rex app are open."
      }
    />
    {/* The question is the one thing to answer while it's asked. */}
    <Button
      text="New bot"
      look={props.list.offering() ? "plain" : "strong"}
      press={props.list.newBot}
    />
  </Across>
);

function Offer(props: { list: List }) {
  const text =
    "Add bots to Rex? Bots will start whenever the Rex app is open, and this list will be in the command palette and come back after a restart.";
  return (
    <Across alignItems="center" gap={1} paddingX={2}>
      <Label content={text} fg={COLOR.text} wrapMode="word" flexShrink={1} flexGrow={1} />
      <Button text="Add to Rex" extra="y" look="strong" press={props.list.add} />
      <Button text="Not now" extra="n" press={props.list.notNow} />
    </Across>
  );
}

type Action = Readonly<{ text: string; press: () => void }>;

// A bot can be tried at once. A file with a mistake can only be edited.
const actions = (list: List, { file, ok }: BotFile): Action[] => [
  ...(ok ? [{ text: "Run now", press: () => list.runNow(file) }] : []),
  { text: "Edit", press: () => list.edit(file) },
];

// id: the bot's file, or EXAMPLE. current: whether the keys act on this row, which is filled.
// point: makes a row current, called with its id when the mouse moves over it, as in the PR list.
// icons: whether the list is wide enough for icons. look: what the bot's icon shows, at the start of the row; the example has neither icon nor
// stripe. color: the bot's color setting, for its stripe; auto when the file doesn't choose or
// can't be read.
type RowProps = ParentProps<{
  id: string;
  current: boolean;
  point: (id: string) => void;
  icons: boolean;
  actions: readonly Action[];
  look?: Look;
  color?: BotColor | "auto";
}>;

// The narrowest list that has room for an icon beside a row's lines and buttons, with the times
// of its runs in full. A narrower list leaves the icons out; the stripe stays.
export const ICONS_FROM_COLUMNS = 90;

const Row = (props: RowProps) => {
  const look = () => (props.icons ? props.look : undefined);
  const stripe = () => COLOR[SHADE[colorFor(props.id, props.color ?? "auto")]];
  return (
    <box
      id={props.id}
      backgroundColor={props.current ? COLOR.row : COLOR.background}
      onMouseOver={() => props.point(props.id)}
      flexShrink={0}
      border={["bottom"]}
      customBorderChars={BOTTOM_LINE}
      borderColor={COLOR.line}
    >
      <box
        flexDirection="row"
        gap={2}
        paddingLeft={props.look ? 1 : 2}
        paddingRight={2}
        paddingTop={1}
        border={props.look ? ["left"] : []}
        customBorderChars={STRIPE}
        borderColor={stripe()}
      >
        <Show when={look()}>
          {(look: Accessor<Look>) => (
            <SignalIcon look={look()} under={props.current ? COLOR.row : undefined} />
          )}
        </Show>
        <box flexGrow={1} flexShrink={1}>
          {props.children}
        </box>
        <Across gap={1}>
          <For each={props.actions}>
            {({ text, press }) => <Button text={text} press={press} />}
          </For>
        </Across>
      </box>
    </box>
  );
};

type Ready = Extract<BotFile, { ok: true }>;
type Mistaken = Extract<BotFile, { ok: false }>;

// The buttons are three lines tall, so this line makes no row taller.
const DOING: Readonly<Record<Doing, Readonly<{ text: string; color: keyof Theme }>>> = {
  working: { text: "Working", color: "accent" },
  blocked: { text: "Waiting for you", color: "warn" },
};

// doing: what Claude says in the bot's latest run, when it's working or waiting for you.
const Bot = (props: Ready & { checked: Checked | null; doing: Doing | undefined }) => (
  <>
    <Across gap={2}>
      <Label content={props.bot.name} fg={COLOR.text} />
      <Label content={scheduleShown(props.bot.schedule)} />
    </Across>
    <Label content={times(props, props.checked)} />
    <Show when={props.doing}>
      {(doing: Accessor<Doing>) => (
        <Label content={DOING[doing()].text} fg={COLOR[DOING[doing()].color]} />
      )}
    </Show>
  </>
);

const Broken = (props: Mistaken) => (
  <>
    <Label content={props.file} fg={COLOR.text} />
    <Label content={props.error} fg={COLOR.bad} wrapMode="word" />
  </>
);

// Why the bot in this file didn't start, until it starts. The list counts each reason it finds
// as shown, so each row says its own, whatever the line above the rows says.
const WhyNotStarted = (props: { file: BotFile; checked: Checked | null }) => (
  <Show when={props.checked && whyNotStarted(props.checked, props.file)}>
    {(why: Accessor<string>) => <Label content={why()} fg={COLOR.bad} wrapMode="word" />}
  </Show>
);

/**
 * What a bot's icon shows: a storm when its file has a mistake; working or waiting as its agent is
 * in its latest run; rain when it didn't start; otherwise idle.
 */
export function lookOf(file: BotFile, checked: Checked | null, doing: Doing | undefined): Look {
  if (!file.ok) return "broken";
  if (doing === "working") return "working";
  if (doing === "blocked") return "waiting";
  if (checked && whyNotStarted(checked, file)) return "notStarted";
  return "idle";
}

// A bot that's due starts at the next check, unless it keeps one tab and waits for it.
function times({ file, bot }: Ready, checked: Checked | null) {
  const run = checked?.runs[file];
  const next = run && nextRun(bot.schedule, new Date(run.since));
  if (!checked || !next) return "";
  const last = run.lastRun ? when(new Date(run.lastRun)) : "never";
  const due = checked.held.includes(file) ? "waits for its tab" : "due now";
  return `Next: ${next <= checked.at ? due : when(next)}   Last: ${last}`;
}
