import { For, Show } from "solid-js";
import { Across, COLOR, Label, Link } from "../../shared/screen/parts.tsx";
import { footerMessage, type List } from "../list.ts";

const KEYS = [
  ["↑↓", "Move"],
  ["←→", "List"],
  ["enter", "Open"],
  ["space", "Seen"],
  ["a", "Ack"],
  ["c", "Claude"],
  ["/", "Search"],
  ["r", "Refresh"],
] as const;
const SWITCH_KEY = ["s", "Account"] as const;

const clock = (time: Date) =>
  [time.getHours(), time.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");

// switchAccount: null when there's only one account.
type FooterProps = { list: List; host: string; switchAccount: (() => void) | null };

export function Footer(props: FooterProps) {
  const updated = () => {
    const { feed } = props.list.state;
    return feed.kind === "ready" ? `Updated ${clock(feed.fetchedAt)}` : "";
  };
  const keys = () => (props.switchAccount ? [...KEYS, SWITCH_KEY] : KEYS);
  const message = () => footerMessage(props.list.state);
  const bad = () => message()?.bad ?? false;
  // Keys that don't fit move to the next line whole, at the right, and a message wraps.
  return (
    <Across flexWrap="wrap" justifyContent="flex-end" paddingX={1}>
      <Across flexGrow={1} flexShrink={1} gap={2} marginRight={2}>
        <Show when={props.switchAccount}>
          <Link text={props.host} color={COLOR.muted} open={() => props.switchAccount?.()} />
        </Show>
        {/* An error is shown in place of the keys. */}
        <Label
          content={message()?.text ?? updated()}
          fg={bad() ? COLOR.bad : COLOR.muted}
          wrapMode={message() ? "word" : "none"}
          truncate={!message()}
          flexShrink={1}
        />
      </Across>
      <For each={keys()}>
        {([key, does]) => (
          <Label visible={!bad()}>
            <span style={{ fg: COLOR.text }}>{key}</span>
            {` ${does}  `}
          </Label>
        )}
      </For>
    </Across>
  );
}
