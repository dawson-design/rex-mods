// A bot's robot on screen: its look's frames as three lines of text, stepping on a timer while the
// look moves. draw.ts puts each frame together from the drawings in crew.ts.

import { createTextAttributes } from "@opentui/core";
import { createEffect, createSignal, For, on, onCleanup } from "solid-js";
import { COLOR } from "../../../shared/screen/parts.tsx";
import { mix } from "../../../shared/screen/theme.ts";
import type { BotColor } from "../../bot.ts";
import { EMOJI, LOOKS } from "./crew.ts";
import { drawFrame, robotOf } from "./draw.ts";
import { type Crew, type Ink, type Look, ROBOT } from "./robot.ts";

/** Calls `act` after `ms` milliseconds, and returns what cancels it. */
export type Wait = (ms: number, act: () => void) => () => void;

const realWait: Wait = (ms, act) => {
  const timer = setTimeout(act, ms);
  return () => clearTimeout(timer);
};

const BOLD = createTextAttributes({ bold: true });

// The theme's color for each of a robot's colors: Rex's own three, and the terminal's blue, green
// and yellow, each made readable on its background.
const SHADE: Readonly<Record<BotColor, keyof typeof COLOR>> = {
  orange: "orange",
  pink: "pink",
  violet: "violet",
  blue: "accent",
  green: "good",
  yellow: "warn",
};

/**
 * A bot's robot, ROBOT.columns wide and ROBOT.rows tall, showing its look. A look with one frame
 * is still and starts no timer; one with more steps through them, round and round, until the look
 * changes or the robot leaves the screen.
 * @param props.crew which robot.
 * @param props.color its color, from colorFor.
 * @param props.look what it shows.
 * @param props.emoji shown in place of the look's own, such as a clock face for the bot's next run.
 * @param props.wait the timer, which tests replace; setTimeout when not given.
 */
export function Robot(props: {
  crew: Crew;
  color: BotColor;
  look: Look;
  emoji?: string | undefined;
  wait?: Wait;
}) {
  const [index, setIndex] = createSignal(0);
  createEffect(
    on(
      () => props.look,
      (look) => {
        setIndex(0);
        const animation = LOOKS[look];
        if (animation.length < 2) return;
        const wait = props.wait ?? realWait;
        let cancel = () => {};
        const step = (at: number) => {
          cancel = wait(animation[at]?.ms ?? 0, () => {
            const next = (at + 1) % animation.length;
            setIndex(next);
            step(next);
          });
        };
        step(0);
        onCleanup(() => cancel());
      },
    ),
  );
  const lines = () => {
    const animation = LOOKS[props.look];
    const emoji = props.emoji ?? (props.look === "working" ? "" : EMOJI[props.look]);
    return drawFrame(robotOf(props.crew), animation[index()] ?? animation[0], emoji);
  };
  const own = () => COLOR[SHADE[props.color]];
  const INKS: Readonly<Record<Ink, () => string>> = {
    text: () => COLOR.text,
    muted: () => COLOR.muted,
    self: own,
    // Halfway to the row's fill, the nearest color to the background the theme has.
    dim: () => mix(own(), COLOR.row, 0.5),
  };
  const ink = (name: Ink) => INKS[name]();
  return (
    <box width={ROBOT.columns} height={ROBOT.rows} flexShrink={0}>
      <For each={lines()}>
        {(line) => (
          <text>
            <For each={line}>
              {(run) => (
                <span style={{ fg: ink(run.ink), attributes: run.bold ? BOLD : 0 }}>
                  {run.text}
                </span>
              )}
            </For>
          </text>
        )}
      </For>
    </box>
  );
}
