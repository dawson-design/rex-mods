// The icon at the start of a bot's row, showing what the bot is doing: an animated line drawing,
// shown as a terminal image. The frames are PNGs rendered ahead of time (frames/), one set for dark
// terminals and one for light; looks.json says how many frames each look has and how long each
// shows.

import { readFileSync } from "node:fs";
import { CliRenderEvents, NativeImage, type ThemeMode } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { type Accessor, createEffect, createSignal, onCleanup } from "solid-js";
import LOOKS from "./frames/looks.json";

/**
 * What a bot's icon shows, from what the list knows about the bot:
 * - idle: nothing is happening; a still clock;
 * - working: its agent is working in the bot's latest run (Doing "working" in check.ts); a wheel;
 * - waiting: its agent is waiting for the person (Doing "blocked"); a bell;
 * - broken: the bot's file has a mistake; a thunderstorm;
 * - notStarted: the bot didn't start (whyNotStarted in check.ts); a rain cloud.
 */
export type Look = keyof typeof LOOKS;

/** The frames of each look: how many, and how many milliseconds each shows. */
export const FRAMES: Readonly<Record<Look, { frames: number; ms: number }>> = LOOKS;

/** How many cells the icon takes. */
export const ICON = { columns: 7, rows: 3 };

type Theme = "dark" | "light";
const themeOf = (mode: ThemeMode | null): Theme => (mode === "light" ? "light" : "dark");

/**
 * Where a frame's PNG is.
 * @param theme the set: dark for dark terminals, light for light ones.
 * @param index from 0 to the look's frames - 1.
 */
export const frameFile = (theme: Theme, look: Look, index: number) =>
  new URL(`./frames/${theme}/${look}-${index}.png`, import.meta.url);

// Each frame's image, decoded the first time it shows and kept.
const decoded = new Map<string, NativeImage>();
function frameOf(theme: Theme, look: Look, index: number) {
  const key = `${theme}/${look}-${index}`;
  const known = decoded.get(key);
  if (known) return known;
  const image = NativeImage.decode(readFileSync(frameFile(theme, look, index)));
  decoded.set(key, image);
  return image;
}

// The terminal's light or dark mode, following it when it changes. Dark until the terminal says.
function useThemeMode(): Accessor<Theme> {
  const renderer = useRenderer();
  const [theme, setTheme] = createSignal(themeOf(renderer.themeMode));
  const follow = (mode: ThemeMode) => setTheme(themeOf(mode));
  renderer.on(CliRenderEvents.THEME_MODE, follow);
  onCleanup(() => renderer.off(CliRenderEvents.THEME_MODE, follow));
  return theme;
}

/**
 * A bot's icon, ICON.columns wide and ICON.rows tall, in the frames for the terminal's light or
 * dark mode. A look with one frame is still and starts no timer; one with more steps through them,
 * round and round, until the look changes.
 * @param props.look what the bot is doing.
 */
export function SignalIcon(props: { look: Look }) {
  const theme = useThemeMode();
  const [index, setIndex] = createSignal(0);
  createEffect(() => {
    const { frames, ms } = FRAMES[props.look];
    setIndex(0);
    if (frames < 2) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % frames), ms);
    onCleanup(() => clearInterval(timer));
  });
  return (
    <box width={ICON.columns} height={ICON.rows} flexShrink={0}>
      <image
        source={frameOf(theme(), props.look, index())}
        fit="fit"
        protocol="auto"
        width={ICON.columns}
        height={ICON.rows}
      />
    </box>
  );
}
