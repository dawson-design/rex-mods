import type { InputRenderable } from "@opentui/core";
import { type List, unacked } from "../list.ts";
import { listed, VIEWS } from "../pulls/list.ts";
import { isNew } from "../pulls/marks.ts";
import type { View } from "../state.ts";
import { Button } from "./button.tsx";
import { Across, COLOR, Label, useHover } from "./parts.tsx";

type HeaderProps = { list: List; searchRef: (input: InputRenderable) => void };

export function Header(props: HeaderProps) {
  const anyNew = () => props.list.visible().some((item) => isNew(item, props.list.state.marks));
  return (
    <Across flexWrap="wrap" alignItems="center" columnGap={1} paddingX={1}>
      <Label content="To review:" />
      <ViewTab view="review" list={props.list} />
      <ViewTab view="tagged" list={props.list} />
      <Label content="│" fg={COLOR.border} />
      <ViewTab view="opened" list={props.list} />
      <box flexGrow={1} />
      <Button text="Mark all seen" visible={anyNew()} press={props.list.seeAll} />
      <Search {...props} />
      <Button
        text={props.list.state.refreshing ? "Refreshing" : "Refresh"}
        press={props.list.refresh}
      />
      <Button text="Settings" press={props.list.openSettings} />
    </Across>
  );
}

function ViewTab(props: { view: View; list: List }) {
  const all = () => listed(unacked(props.list.state), props.view, "");
  const anyNew = () => all().some((item) => isNew(item, props.list.state.marks));
  return (
    <Button
      text={VIEWS[props.view].label}
      extra={String(all().length)}
      extraColor={anyNew() ? COLOR.accent : COLOR.muted}
      look={props.view === props.list.state.view ? "selected" : "plain"}
      press={() => props.list.show(props.view)}
    />
  );
}

function Search(props: HeaderProps) {
  const { events } = useHover("text");
  let input: InputRenderable | undefined;
  return (
    <Across gap={1} {...events} onMouseDown={() => input?.focus()}>
      <Label content="/" fg={COLOR.accent} />
      <input
        ref={(created: InputRenderable) => {
          input = created;
          props.searchRef(created);
        }}
        width={18}
        placeholder="Search"
        placeholderColor={COLOR.muted}
        textColor={COLOR.text}
        focusedTextColor={COLOR.text}
        backgroundColor={COLOR.background}
        focusedBackgroundColor={COLOR.field}
        onInput={props.list.search}
      />
    </Across>
  );
}
