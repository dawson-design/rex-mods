import { useKeyboard } from "@opentui/solid";
import { For } from "solid-js";
import { Button } from "../../shared/screen/button.tsx";
import { COLOR, Label } from "../../shared/screen/parts.tsx";

type QuestionProps = {
  text: string;
  options: readonly string[];
  answer: (option: number) => void;
};

// Each option is a button, and has a key: Enter for the only one, or else its number.
export function Question(props: QuestionProps) {
  const only = () => props.options.length === 1;
  useKeyboard(({ name }) => {
    const option = only() && name === "return" ? 0 : Number(name) - 1;
    if (props.options[option] !== undefined) props.answer(option);
  });
  return (
    <box
      width="100%"
      height="100%"
      alignItems="center"
      justifyContent="center"
      gap={1}
      padding={2}
      backgroundColor={COLOR.background}
    >
      <Label content={props.text} fg={COLOR.text} wrapMode="word" />
      <For each={props.options}>
        {(option, at) => (
          <Button
            text={option}
            extra={only() ? "enter" : String(at() + 1)}
            look="strong"
            press={() => props.answer(at())}
          />
        )}
      </For>
    </box>
  );
}
