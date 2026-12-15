// The icon at the start of a row in either mod's list, showing the state of a bot or a PR: a line
// drawing, shown as a terminal image, still or animated. The frames are PNGs rendered ahead of time (frames/), one set for dark
// terminals and one for light; looks.json says how many frames each look has and how long each
// shows, and frames/index.ts imports each PNG so a compiled build embeds it. A frame on a row with a color of its own is laid over that color first (blend.ts).

import { readFileSync } from "node:fs";
import { CliRenderEvents, type CliRenderer, NativeImage, type ThemeMode } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { type Accessor, createEffect, createSignal, onCleanup } from "solid-js";
import { overColor } from "./blend.ts";
import { FRAME_FILES } from "./frames/index.ts";
import LOOKS from "./frames/looks.json";

/**
 * What a bot's icon shows, from what the list knows about the bot (rex-bots' list.tsx):
 * - idle: nothing is happening; a still clock;
 * - working: its agent is working in the bot's latest run (Doing "working" in check.ts); a turning gear;
 * - waiting: its agent is waiting for the person (Doing "blocked"); a bell;
 * - broken: the bot's file has a mistake; a thunderstorm;
 * - notStarted: the bot didn't start (whyNotStarted in check.ts); a rain cloud.
 *
 * And a PR's, in rex-prs (lookOf in pulls/look.ts), each still and drawn after GitHub's own
 * Octicon for that state, besides working and waiting for its agent:
 * - failing: checks failing, conflicts, or its agent failed; an x in a circle;
 * - changes: changes were requested; a page with a plus and a minus (file-diff);
 * - pending: checks are running; a dot in a ring;
 * - approved: someone approved it; a tick in a circle;
 * - review: someone asked you to review it; an eye;
 * - draft: a draft; the pull request mark with dots for its line;
 * - open: waiting on others; the pull request mark.
 */
export type Look = keyof typeof LOOKS;

/** The frames of each look: how many, and how many milliseconds each shows. */
export const FRAMES: Readonly<Record<Look, { frames: number; ms: number }>> = LOOKS;

/** How many cells the icon takes, unless it's given a size: a bot row's. */
export const ICON: Size = { columns: 7, rows: 3 };

/** An icon's size in terminal cells. */
export type Size = Readonly<{ columns: number; rows: number }>;

type Theme = "dark" | "light";
const themeOf = (mode: ThemeMode | null): Theme => (mode === "light" ? "light" : "dark");

/**
 * Where a frame's PNG is: in the source tree, or embedded in a compiled build.
 * @param theme the set: dark for dark terminals, light for light ones.
 * @param index from 0 to the look's frames - 1.
 * @throws when frames/index.ts has no such frame, which is a bug: signals.test.ts checks every one.
 */
export function frameFile(theme: Theme, look: Look, index: number): string {
  const file = FRAME_FILES[`${theme}/${look}-${index}`];
  if (!file) throw new Error(`No icon frame ${theme}/${look}-${index}.`);
  return file;
}

const decoded = new Map<string, NativeImage>();

/**
 * A frame's image, decoded the first time it's asked for and kept, once for each color it's laid
 * over. The list owns the images it gets: it must not dispose of them.
 * @param under the color to lay the frame over, as #rrggbb, or undefined to leave it see-through.
 */
export function frameImage(theme: Theme, look: Look, index: number, under: string | undefined) {
  const key = `${theme}/${look}-${index}/${under ?? "clear"}`;
  const known = decoded.get(key);
  if (known) return known;
  const image = NativeImage.decode(readFileSync(frameFile(theme, look, index)));
  const shown = under ? laidOver(image, under) : image;
  decoded.set(key, shown);
  return shown;
}

// The image laid over a color, as a new image; the one given is disposed of.
function laidOver(image: NativeImage, color: string) {
  const { data, width, height, stride } = image.raw("rgba8");
  const opaque = NativeImage.fromRgba(overColor(data, color), width, height, stride);
  image.dispose();
  return opaque;
}

// Each renderer's light or dark mode, shared by all its icons: a listener for each icon trips
// Node's warning about too many once a list has more than ten rows.
const modes = new WeakMap<CliRenderer, Accessor<Theme>>();

// The terminal's light or dark mode, following it when it changes. Dark until the terminal says.
// The listener lasts as long as the renderer.
function useThemeMode(): Accessor<Theme> {
  const renderer = useRenderer();
  const known = modes.get(renderer);
  if (known) return known;
  const [theme, setTheme] = createSignal(themeOf(renderer.themeMode));
  renderer.on(CliRenderEvents.THEME_MODE, (mode: ThemeMode) => setTheme(themeOf(mode)));
  modes.set(renderer, theme);
  return theme;
}

/**
 * An icon, ICON.columns wide and ICON.rows tall unless given a size, in the frames for the terminal's light or
 * dark mode. A look with one frame is still and starts no timer; one with more steps through them,
 * round and round, until the look changes.
 * @param props.look the state of the row's bot or PR.
 * @param props.under the color of the row it's on, as #rrggbb, or undefined on a row that leaves
 *   the terminal's own background.
 * @param props.size how many cells it takes; ICON when left out.
 */
export function SignalIcon(props: { look: Look; under?: string | undefined; size?: Size }) {
  const size = () => props.size ?? ICON;
  const theme = useThemeMode();
  const [index, setIndex] = createSignal(0);
  createEffect(() => {
    const { frames, ms } = FRAMES[props.look];
    setIndex(0);
    if (frames < 2) return;
    const timer = setInterval(() => setIndex((i) => (i + 1) % frames), ms);
    onCleanup(() => clearInterval(timer));
  });
  // The image redraws for a new look before the effect above sets the index back to 0, so the
  // index is kept within the new look's frames.
  const frame = () => index() % FRAMES[props.look].frames;
  return (
    <box width={size().columns} height={size().rows} flexShrink={0}>
      <image
        source={frameImage(theme(), props.look, frame(), props.under)}
        fit="fit"
        protocol="auto"
        width={size().columns}
        height={size().rows}
      />
    </box>
  );
}
