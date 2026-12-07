// The colors and small parts the whole screen is made of.

import {
  type BorderCharacters,
  type CliRenderer,
  type ColorInput,
  createTextAttributes,
  type MousePointerStyle,
  type TerminalColors,
} from "@opentui/core";
import { type BoxProps, type TextProps, useRenderer } from "@opentui/solid";
import { createSignal } from "solid-js";
import { type Theme, themeFrom } from "./theme.ts";

// The theme the screen shows. It starts as the neutral dark one, until the terminal says its own.
const [theme, setTheme] = createSignal<Theme>(themeFrom(null, null));

/**
 * The color of each part of the screen, from the theme shown now. Each is read as the screen
 * draws, so whatever reads one in the screen is drawn again when the theme changes. A color kept
 * outside the screen, as in a constant, wouldn't be: keep the part's name there instead.
 */
export const COLOR: Theme = Object.defineProperties(
  {},
  Object.fromEntries(
    Object.keys(theme()).map((part) => [
      part,
      { enumerable: true, get: () => theme()[part as keyof Theme] },
    ]),
  ),
) as Theme;

// How long the terminal has to say what its colors are. Rex's answers in a few milliseconds.
const PALETTE_WAIT_MS = 300;

/**
 * Shows the terminal's own colors, and follows them when the person's theme changes, as when the
 * system switches between light and dark, until the renderer is destroyed. Waits for the
 * terminal's colors first, so the screen's first frame is drawn in them. A terminal that doesn't
 * say leaves the neutral colors for the theme it reports.
 * @param renderer the renderer the screen is drawn by.
 */
export async function followTheme(renderer: CliRenderer) {
  const show = (colors: TerminalColors | null) => setTheme(themeFrom(colors, renderer.themeMode));
  renderer.on("palette", show);
  renderer.once("destroy", () => renderer.off("palette", show));
  show(await renderer.getPalette({ timeout: PALETTE_WAIT_MS }).catch(() => null));
}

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
  color: ColorInput;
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
