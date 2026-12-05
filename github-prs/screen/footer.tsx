import { For, Show } from "solid-js";
import type { List } from "../list.ts";
import { Across, COLOR, Label, Link } from "./parts.tsx";

const KEYS = [
  ["↑↓", "Move"],
  ["←→", "List"],
  ["enter", "Open"],
  ["space", "Seen"],
  ["a", "Ack"],
  ["c", "Agent"],
  ["/", "Search"],
  ["r", "Refresh"],
  [",", "Settings"],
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
  const bad = () => props.list.state.message?.bad ?? false;
  return (
    <Across justifyContent="space-between" gap={2} paddingX={1}>
      <Across maxWidth="100%" gap={2}>
        <Show when={props.switchAccount}>
          <Link text={props.host} color={COLOR.muted} open={() => props.switchAccount?.()} />
        </Show>
        {/* An error is shown in full, in place of the keys. */}
        <Label
          content={props.list.state.message?.text ?? updated()}
          fg={bad() ? COLOR.bad : COLOR.muted}
          wrapMode={bad() ? "word" : "none"}
          truncate={!bad()}
          flexShrink={1}
        />
      </Across>
      <Label visible={!bad()} flexShrink={1}>
        <For each={keys()}>
          {([key, does]) => (
            <>
              <span style={{ fg: COLOR.text }}>{key}</span>
              {` ${does}  `}
            </>
          )}
        </For>
      </Label>
    </Across>
  );
}
