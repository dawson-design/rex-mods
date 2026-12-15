// One PR in the list: a stripe in its repo's color, its icon, its name and badges, its title, and
// its buttons when it's highlighted.

import { For, Show } from "solid-js";
import { Button } from "../../shared/screen/button.tsx";
import { Across, BOTTOM_LINE, COLOR, Label, Link, useHover } from "../../shared/screen/parts.tsx";
import { ICON, SignalIcon } from "../../shared/screen/signals/SignalIcon.tsx";
import { pickColor, SHADE, STRIPE } from "../../shared/screen/stripe.ts";
import type { Theme } from "../../shared/screen/theme.ts";
import { actionLabel, agentAction, agentBadge, findTab } from "../agent/tab.ts";
import type { List } from "../list.ts";
import { ago, type Badge, badges, byDependabot } from "../pulls/list.ts";
import { lookOf } from "../pulls/look.ts";
import { isNew } from "../pulls/marks.ts";
import { type Pull, shortRepo } from "../pulls/pull.ts";

// The part of the theme each badge's tone is drawn in.
const TONE: Readonly<Record<Badge["tone"], keyof Theme>> = {
  bad: "bad",
  warn: "warn",
  good: "good",
  quiet: "muted",
  agent: "accent",
};

// Wide enough for the buttons, which take the time's place. The badges beside it stay put.
const SLOT_WIDTH = 20;

// The narrowest list with room for an icon beside a row's name, badges and time. A narrower list
// leaves the icons out; the stripe stays.
export const ICONS_FROM_COLUMNS = 90;

// As tall as a bot's row in rex-bots: a line of padding, then room for an icon, the same size as
// a bot's, beside the two lines. Rows are this tall at every width, so they don't jump when the
// icons appear.
const ROW_HEIGHT = 1 + ICON.rows;

// icons: whether the list is wide enough for icons, worked out once by the list, since a width
// listener for each row trips Node's warning about too many.
type RowProps = { item: Pull; list: List; now: number; icons: boolean };

// Each row has a stripe in its repo's color down its left edge, then the PR's icon when the list is
// wide enough, then its two lines.
export function Row(props: RowProps) {
  const { events } = useHover("pointer");
  const current = () => props.list.state.current === props.item.id;
  const agent = () => findTab(props.list.state.tabs, props.item)?.agent ?? null;
  return (
    <box
      id={props.item.id}
      flexShrink={0}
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
      <box
        flexDirection="row"
        gap={2}
        height={ROW_HEIGHT}
        paddingLeft={1}
        paddingRight={2}
        paddingTop={1}
        border={["left"]}
        customBorderChars={STRIPE}
        borderColor={COLOR[SHADE[pickColor(props.item.repo)]]}
      >
        <Show when={props.icons}>
          <SignalIcon
            look={lookOf(props.item, agent())}
            under={current() ? COLOR.row : undefined}
          />
        </Show>
        <box flexGrow={1} flexShrink={1}>
          <NameLine {...props} current={current()} />
          <TitleLine {...props} current={current()} />
        </box>
        <Buttons {...props} current={current()} />
      </box>
    </box>
  );
}

type LineProps = RowProps & { current: boolean };

const fresh = (props: RowProps) => isNew(props.item, props.list.state.marks);
const ink = (props: RowProps) => (fresh(props) ? COLOR.text : COLOR.seen);
const action = ({ item, list }: RowProps) =>
  agentAction(item, list.state.tabs, list.state.preparing);

// The agent's badge is a link to its tab when the PR has one. The other badges are plain text.
function NameLine(props: LineProps) {
  const name = () => `${shortRepo(props.item.repo)} #${props.item.number}`;
  const { state } = props.list;
  const agent = () => agentBadge(props.item, state.tabs, action(props), props.current, state.agent);
  const linked = () => (findTab(state.tabs, props.item) ? agent() : null);
  const plain = () => [...badges(props.item), ...(linked() ? [] : [agent() ?? []].flat())];
  return (
    <Across justifyContent="space-between" gap={2} height={1}>
      <Across flexShrink={1} flexGrow={1}>
        <Label content={fresh(props) ? "●" : ""} fg={COLOR.pink} width={2} flexShrink={0} />
        <Link text={name()} color={ink(props)} shrink open={() => props.list.open(props.item)} />
        <Author item={props.item} />
      </Across>
      <Across gap={2}>
        <Show when={plain().length > 0}>
          <Label flexShrink={0}>
            <For each={plain()}>
              {({ text, tone }, at) => (
                <span style={{ fg: COLOR[TONE[tone]] }}>{at() > 0 ? `  ${text}` : text}</span>
              )}
            </For>
          </Label>
        </Show>
        <Show when={linked()} keyed>
          {({ text, tone }: Badge) => (
            <Link text={text} color={COLOR[TONE[tone]]} open={() => props.list.agent(props.item)} />
          )}
        </Show>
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
  const agent = () => action(props);
  const busy = () => agent() === "starting" || agent() === "waiting";
  return (
    <Across position="absolute" top={0} right={2} gap={1} visible={props.current}>
      <Button text="Ack" look="strong" press={() => props.list.ack(props.item)} />
      <Button
        text={actionLabel(props.item, agent() ?? "start")}
        look={busy() ? "waiting" : "strong"}
        visible={agent() !== null}
        press={() => props.list.agent(props.item)}
      />
    </Across>
  );
}
