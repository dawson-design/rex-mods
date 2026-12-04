import { COLOR, Label, useHover } from "./parts.tsx";

// How a button is filled, and the color of its text.
const STYLE = {
  plain: { fill: COLOR.background, hover: COLOR.field, color: COLOR.muted },
  selected: { fill: COLOR.line, hover: COLOR.line, color: COLOR.text },
  strong: { fill: "#1f3a5f", hover: "#2f5c94", color: COLOR.text },
  waiting: { fill: "#1b2638", hover: "#1b2638", color: COLOR.muted },
} as const;

type ButtonProps = {
  text: string;
  press: () => void;
  look?: keyof typeof STYLE;
  // A count or a key, after the text.
  extra?: string;
  extraColor?: string;
  visible?: boolean;
};

// Half blocks above and below the text make the button two lines tall. Its click must not
// reach the row, which would mark the PR seen.
export function Button(props: ButtonProps) {
  const { hovered, events } = useHover("pointer");
  const style = () => STYLE[props.look ?? "plain"];
  const fill = () => (hovered() ? style().hover : style().fill);
  const extra = () => (props.extra ? ` ${props.extra}` : "");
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
      <Label fg={style().color} bg={fill()}>
        {`  ${props.text}`}
        <span style={{ fg: props.extraColor ?? COLOR.muted }}>{extra()}</span>
        {"  "}
      </Label>
      <Label content={"▀".repeat(width())} fg={fill()} />
    </box>
  );
}
