// One PR in the list.

import { For } from "solid-js";
import { Button } from "../../shared/screen/button.tsx";
import { Across, BOTTOM_LINE, COLOR, Label, Link, useHover } from "../../shared/screen/parts.tsx";
import type { Theme } from "../../shared/screen/theme.ts";
import { actionLabel, claudeAction, claudeBadge } from "../claude/tab.ts";
import type { List } from "../list.ts";
import { ago, type Badge, badges, byDependabot } from "../pulls/list.ts";
import { isNew } from "../pulls/marks.ts";
import { type Pull, shortRepo } from "../pulls/pull.ts";

// The part of the theme each badge's tone is drawn in.
const TONE: Readonly<Record<Badge["tone"], keyof Theme>> = {
  bad: "bad",
  warn: "warn",
  good: "good",
  quiet: "muted",
  claude: "accent",
};

// Wide enough for the buttons, which take the time's place. The badges beside it stay put.
const SLOT_WIDTH = 20;

type RowProps = { item: Pull; list: List; now: number };

export function Row(props: RowProps) {
  const { events } = useHover("pointer");
  const current = () => props.list.state.current === props.item.id;
  return (
    <box
      id={props.item.id}
      flexShrink={0}
      paddingX={2}
      paddingTop={1}
      border={["bottom"]}
      customBorderChars={BOTTOM_LINE}
      borderColor={COLOR.line}
      backgroundColor={current() ? COLOR.row : COLOR.background}
      onMouseOver={() => {
        props.list.highlight(props.item.id);
        events.onMouseOver();
      }}
      onMouseOut={events.onMouseOut}
      onMouseDown={() => props.list.pick(props.item)}
    >
      <NameLine {...props} current={current()} />
      <TitleLine {...props} current={current()} />
      <Buttons {...props} current={current()} />
    </box>
  );
}

type LineProps = RowProps & { current: boolean };

const fresh = (props: RowProps) => isNew(props.item, props.list.state.marks);
const ink = (props: RowProps) => (fresh(props) ? COLOR.text : COLOR.seen);
const action = ({ item, list }: RowProps) =>
  claudeAction(item, list.state.tabs, list.state.preparing);

function NameLine(props: LineProps) {
  const name = () => `${shortRepo(props.item.repo)} #${props.item.number}`;
  const claude = () => claudeBadge(props.item, props.list.state.tabs, action(props), props.current);
  const shown = () => [...badges(props.item), ...[claude() ?? []].flat()];
  return (
    <Across justifyContent="space-between" gap={2} height={1}>
      <Across flexShrink={1} flexGrow={1}>
        <Label content={fresh(props) ? "●" : ""} fg={COLOR.accent} width={2} flexShrink={0} />
        <Link text={name()} color={ink(props)} shrink open={() => props.list.open(props.item)} />
        <Author item={props.item} />
      </Across>
      <Across gap={2}>
        <Label flexShrink={0}>
          <For each={shown()}>
            {({ text, tone }, at) => (
              <span style={{ fg: COLOR[TONE[tone]] }}>{at() > 0 ? `  ${text}` : text}</span>
            )}
          </For>
        </Label>
        <box width={SLOT_WIDTH} flexShrink={0} alignItems="flex-end">
          <Label content={ago(props.item.updatedAt, props.now)} visible={!props.current} />
        </box>
      </Across>
    </Across>
  );
}

function Author(props: { item: Pull }) {
  const bot = () => byDependabot(props.item);
  const name = () => (bot() ? "Dependabot" : props.item.author);
  const shown = () => props.item.reason === "review" && name();
  return (
    <Label
      content={shown() ? `  ${name()}` : ""}
      fg={bot() ? COLOR.bot : COLOR.muted}
      flexShrink={100}
      truncate
    />
  );
}

function TitleLine(props: LineProps) {
  return (
    <Across justifyContent="space-between" gap={2} height={1}>
      <Across flexShrink={1} flexGrow={1}>
        <Label content="" width={2} flexShrink={0} />
        <Link
          text={props.item.title}
          color={ink(props)}
          bold={fresh(props)}
          shrink
          open={() => props.list.open(props.item)}
        />
      </Across>
      {/* Stops the title before the buttons. */}
      <Across>
        <box width={SLOT_WIDTH} flexShrink={0} visible={props.current} />
      </Across>
    </Across>
  );
}

function Buttons(props: LineProps) {
  const claude = () => action(props);
  const busy = () => claude() === "starting" || claude() === "waiting";
  return (
    <Across position="absolute" top={0} right={2} gap={1} visible={props.current}>
      <Button text="Ack" look="strong" press={() => props.list.ack(props.item)} />
      <Button
        text={actionLabel(props.item, claude() ?? "start")}
        look={busy() ? "waiting" : "strong"}
        visible={claude() !== null}
        press={() => props.list.claude(props.item)}
      />
    </Across>
  );
}
