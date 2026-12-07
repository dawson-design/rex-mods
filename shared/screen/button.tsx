import type { ColorInput } from "@opentui/core";
import { COLOR, Label, useHover } from "./parts.tsx";
import type { Theme } from "./theme.ts";

// The parts of the theme a button is filled with, and its text, at rest and under the pointer.
// Names, not colors, so a button follows the theme when it changes.
type Look = Readonly<{ fill: keyof Theme; hover: keyof Theme; color: keyof Theme }>;
const STYLE: Readonly<Record<"plain" | "selected" | "strong" | "waiting", Look>> = {
  plain: { fill: "background", hover: "field", color: "muted" },
  selected: { fill: "line", hover: "line", color: "text" },
  strong: { fill: "strong", hover: "strongHover", color: "onStrong" },
  waiting: { fill: "row", hover: "row", color: "muted" },
};

type ButtonProps = {
  text: string;
  press: () => void;
  look?: keyof typeof STYLE;
  // A count or a key, after the text.
  extra?: string;
  extraColor?: ColorInput;
  visible?: boolean;
};

// Half blocks above and below the text make the button two lines tall. Its click must not
// reach the row, which would mark the PR seen.
export function Button(props: ButtonProps) {
  const { hovered, events } = useHover("pointer");
  const style = () => STYLE[props.look ?? "plain"];
  const fill = () => COLOR[hovered() ? style().hover : style().fill];
  const extra = () => (props.extra ? ` ${props.extra}` : "");
  // Muted text is kept readable on every fill but a strong button's, where it takes the text's.
  const extraColor = () => (props.look === "strong" ? COLOR.onStrong : COLOR.muted);
  const width = () => props.text.length + extra().length + 4;
  return (
    <box
      flexShrink={0}
      visible={props.visible ?? true}
      {...events}
      onMouseDown={(event) => {
        event.stopPropagation();
        props.press();
      }}
    >
      <Label content={"▄".repeat(width())} fg={fill()} />
      <Label fg={COLOR[style().color]} bg={fill()}>
        {`  ${props.text}`}
        <span style={{ fg: props.extraColor ?? extraColor() }}>{extra()}</span>
        {"  "}
      </Label>
      <Label content={"▀".repeat(width())} fg={fill()} />
    </box>
  );
}
