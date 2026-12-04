// The colors and small parts the whole screen is made of.

import { type BorderCharacters, createTextAttributes, type MousePointerStyle } from "@opentui/core";
import { type BoxProps, type TextProps, useRenderer } from "@opentui/solid";
import { createSignal } from "solid-js";
import type { Badge } from "../pulls/list.ts";

export const COLOR = {
  background: "#0d1117",
  text: "#f0f6fc",
  seen: "#b1bac4",
  muted: "#9198a1",
  border: "#3d444d",
  line: "#2a313c",
  accent: "#58a6ff",
  bot: "#d2a8ff",
  bad: "#ff9492",
  row: "#13233a",
  field: "#21262d",
} as const;

export const TONE: Readonly<Record<Badge["tone"], string>> = {
  bad: COLOR.bad,
  warn: "#e3b341",
  good: "#56d364",
  quiet: COLOR.muted,
  claude: COLOR.accent,
};

// A line along the bottom edge of its cells, so the rest of each cell pads the row above it.
export const BOTTOM_LINE: BorderCharacters = {
  topLeft: "▁",
  topRight: "▁",
  bottomLeft: "▁",
  bottomRight: "▁",
  horizontal: "▁",
  vertical: "▁",
  topT: "▁",
  bottomT: "▁",
  leftT: "▁",
  rightT: "▁",
  cross: "▁",
};

export function useHover(pointer: MousePointerStyle) {
  const renderer = useRenderer();
  const [hovered, setHovered] = createSignal(false);
  const onMouseOver = () => {
    setHovered(true);
    renderer.setMousePointer(pointer);
  };
  const onMouseOut = () => {
    setHovered(false);
    renderer.setMousePointer("default");
  };
  return { hovered, events: { onMouseOver, onMouseOut } };
}

export const Across = (props: BoxProps) => <box flexDirection="row" flexShrink={0} {...props} />;

// Text can't be selected, so a drag that starts on a row doesn't turn into a selection.
export const Label = (props: TextProps) => (
  <text fg={COLOR.muted} selectable={false} wrapMode="none" {...props} />
);

// Underlined under the pointer. Its click must not reach the row, which would mark the PR seen.
export function Link(props: {
  text: string;
  color: string;
  bold?: boolean;
  shrink?: boolean;
  open: () => void;
}) {
  const [hovered, setHovered] = createSignal(false);
  return (
    <Label
      content={props.text}
      fg={props.color}
      attributes={createTextAttributes({ bold: props.bold ?? false, underline: hovered() })}
      flexShrink={props.shrink ? 1 : 0}
      truncate={props.shrink ?? false}
      onMouseOver={() => setHovered(true)}
      onMouseOut={() => setHovered(false)}
      onMouseDown={(event) => {
        event.stopPropagation();
        props.open();
      }}
    />
  );
}
