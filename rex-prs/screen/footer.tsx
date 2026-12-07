import { For, Show } from "solid-js";
import { Across, COLOR, Label, Link } from "../../shared/screen/parts.tsx";
import { footerMessage, inPlaceOfList, type List, offersSignIn } from "../list.ts";
import type { ListState } from "../state.ts";

type Key = readonly [key: string, does: string];

const MOVING: readonly Key[] = [
  ["↑↓", "Move"],
  ["←→", "List"],
];
const ACTING: readonly Key[] = [
  ["space", "Seen"],
  ["a", "Ack"],
];
const FINDING: readonly Key[] = [
  ["/", "Search"],
  ["r", "Refresh"],
];
const SWITCH_KEY: Key = ["s", "Account"];

// While the list offers to sign in, the key that accepts is named too.
function keysFor(state: ListState, canSwitch: boolean): readonly Key[] {
  const signIn = offersSignIn(state);
  const enter: Key = signIn && inPlaceOfList(state) ? ["enter", "Sign in"] : ["enter", "Open"];
  const l: Key[] = signIn && !inPlaceOfList(state) ? [["l", "Sign in"]] : [];
  const agent: Key = ["c", state.agent];
  return [...MOVING, enter, ...l, ...ACTING, agent, ...FINDING, ...(canSwitch ? [SWITCH_KEY] : [])];
}

const clock = (time: Date) =>
  [time.getHours(), time.getMinutes()].map((n) => String(n).padStart(2, "0")).join(":");

// switchAccount: null when there's only one account.
type FooterProps = { list: List; host: string; switchAccount: (() => void) | null };

export function Footer(props: FooterProps) {
  const updated = () => {
    const { feed } = props.list.state;
    return feed.kind === "ready" ? `Updated ${clock(feed.fetchedAt)}` : "";
  };
  const keys = () => keysFor(props.list.state, props.switchAccount !== null);
  const message = () => footerMessage(props.list.state);
  // Keys that don't fit move to the next line whole, at the right, and a message wraps. An
  // error, in red, keeps the keys as any message does, since it can last until a refresh works.
  return (
    <Across flexWrap="wrap" justifyContent="flex-end" paddingX={1}>
      <Across flexGrow={1} flexShrink={1} gap={2} marginRight={2}>
        <Show when={props.switchAccount}>
          <Link text={props.host} color={COLOR.muted} open={() => props.switchAccount?.()} />
        </Show>
        <Label
          content={message()?.text ?? updated()}
          fg={message()?.bad ? COLOR.bad : COLOR.muted}
          wrapMode={message() ? "word" : "none"}
          truncate={!message()}
          flexShrink={1}
        />
      </Across>
      <For each={keys()}>
        {([key, does]) => (
          <Label>
            <span style={{ fg: COLOR.text }}>{key}</span>
            {` ${does}  `}
          </Label>
        )}
      </For>
    </Across>
  );
}
