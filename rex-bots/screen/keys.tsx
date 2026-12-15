// The list's keys, and the line at the foot of the screen that names them. list.tsx draws the rows
// these keys move between and act on.

import { useKeyboard, useRenderer } from "@opentui/solid";
import { type Accessor, createSignal, For } from "solid-js";
import { Across, COLOR, Label } from "../../shared/screen/parts.tsx";
import type { BotFile } from "../bot.ts";
import type { List } from "../list.ts";

/** The ID of the example's row, which shows when there are no bots. */
export const EXAMPLE = "example";

/**
 * The row the keys act on.
 * @param rows the IDs of the rows, in order: the bots' file names, or EXAMPLE.
 * @returns the current row's ID, or null before a key or the mouse moves to one, or once its row
 * has gone; move, which moves it by delta rows, from the first or last when there's none; and
 * point, which makes the row with this ID current, as the mouse moving over it does.
 */
export function createCurrent(rows: Accessor<readonly string[]>) {
  const [picked, setPicked] = createSignal<string | null>(null);
  const current = () => {
    const id = picked();
    return id !== null && rows().includes(id) ? id : null;
  };
  const move = (delta: number) => {
    const all = rows();
    if (all.length === 0) return;
    const at = all.indexOf(current() ?? "");
    const next = at === -1 ? (delta > 0 ? 0 : all.length - 1) : at + delta;
    setPicked(all[Math.min(Math.max(next, 0), all.length - 1)] ?? null);
  };
  return { current, move, point: (id: string) => setPicked(id) };
}

type Key = readonly [key: string, does: string];

// What enter does on a row: a bot runs, a file with a mistake opens to be fixed, and the example
// is added.
function enterDoes(row: BotFile | typeof EXAMPLE | null): Key | null {
  if (row === null) return null;
  if (row === EXAMPLE) return ["enter", "Add"];
  return ["enter", row.ok ? "Run now" : "Edit"];
}

// While the list asks to be added to Rex, y and n answer it, so n doesn't make a bot.
function keysFor(row: BotFile | typeof EXAMPLE | null, offering: boolean): readonly Key[] {
  const enter = enterDoes(row);
  const edit: Key[] = row !== null && row !== EXAMPLE ? [["e", "Edit"]] : [];
  const answers: readonly Key[] = offering
    ? [
        ["y", "Add to Rex"],
        ["n", "Not now"],
      ]
    : [["n", "New bot"]];
  return [["↑↓", "Move"], ...(enter ? [enter] : []), ...edit, ...answers, ["q", "Quit"]];
}

/**
 * The row the keys act on, as a bot's file or EXAMPLE, or null when there's none.
 * @param files the bots' files.
 * @param id the current row's ID.
 */
export const rowOf = (files: readonly BotFile[], id: string | null) =>
  id === EXAMPLE ? EXAMPLE : (files.find(({ file }) => file === id) ?? null);

/**
 * Makes the keys work: ↑↓ move between rows, enter does a row's first action, e edits a bot, n
 * makes one, y and n answer the offer while it's asked, and q closes the list, as Ctrl-C does. A
 * bot that's starting still finishes starting. Keys with Ctrl, Meta or Option held do nothing.
 * @param list the list the keys act on.
 * @param row the current row.
 * @param move moves the current row by delta rows, and shows it.
 */
export function useListKeys(
  list: List,
  row: Accessor<BotFile | typeof EXAMPLE | null>,
  move: (delta: number) => void,
) {
  const renderer = useRenderer();
  const enter = () => {
    const at = row();
    if (at === EXAMPLE) return list.addExample();
    if (at) return at.ok ? list.runNow(at.file) : list.edit(at.file);
  };
  const edit = () => {
    const at = row();
    if (at && at !== EXAMPLE) return list.edit(at.file);
  };
  const actions = (): Readonly<Record<string, () => unknown>> => ({
    up: () => move(-1),
    down: () => move(1),
    return: enter,
    e: edit,
    n: () => (list.offering() ? list.notNow() : list.newBot()),
    ...(list.offering() ? { y: list.add } : {}),
    q: () => renderer.destroy(),
  });
  useKeyboard((event) => {
    if (event.ctrl || event.meta || event.option) return;
    const act = actions()[event.name];
    if (!act) return;
    event.preventDefault();
    act();
  });
}

/** The keys there are now, each with what it does. */
export function Footer(props: { list: List; row: BotFile | typeof EXAMPLE | null }) {
  const keys = () => keysFor(props.row, props.list.offering());
  return (
    <Across flexWrap="wrap" justifyContent="flex-end" paddingX={1} flexShrink={0}>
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
