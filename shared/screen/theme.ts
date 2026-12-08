// The screen's colors, worked out from the colors of the terminal it runs in, so both mods match
// whatever theme the person chose, light or dark. parts.tsx holds the theme the screen shows and
// follows the terminal's changes to it. Nothing here reads the terminal: it only computes.

import type { TerminalColors } from "@opentui/core";

/** The color of each part of the screen, as #rrggbb, except background, which is transparent. */
export type Theme = Readonly<{
  background: "transparent";
  text: string;
  seen: string;
  muted: string;
  border: string;
  line: string;
  row: string;
  field: string;
  accent: string;
  bot: string;
  bad: string;
  warn: string;
  good: string;
  orange: string;
  pink: string;
  violet: string;
  strong: string;
  strongHover: string;
  onStrong: string;
}>;

/** Whether the terminal's theme is dark or light, as the terminal reports it, or null. */
export type Mode = "dark" | "light" | null;

// What a theme is worked out from: the terminal's background and text, and five of its colors.
type Base = Readonly<{
  background: string;
  text: string;
  blue: string;
  magenta: string;
  red: string;
  yellow: string;
  green: string;
}>;

// Neutral colors, for any of these the terminal doesn't give: GitHub's dark and light ones.
const NEUTRAL: Readonly<Record<"dark" | "light", Base>> = {
  dark: {
    background: "#0d1117",
    text: "#f0f6fc",
    blue: "#58a6ff",
    magenta: "#d2a8ff",
    red: "#ff9492",
    yellow: "#e3b341",
    green: "#56d364",
  },
  light: {
    background: "#ffffff",
    text: "#1f2328",
    blue: "#0969da",
    magenta: "#8250df",
    red: "#d1242f",
    yellow: "#9a6700",
    green: "#1a7f37",
  },
};

// Rex's own colors, from its icon, among those a bot's stripe can be. Unlike the others, they don't
// come from the terminal, so they look like Rex's whatever the theme.
const REX = { orange: "#ff8a3d", pink: "#ff4fa3", violet: "#8f5cff" } as const;

// Where each color is in the terminal's 16-color palette.
const SLOT = { red: 1, green: 2, yellow: 3, blue: 4, magenta: 5 } as const;

// Contrast ratios, as WCAG measures them: 4.5 for text, 3 for the colors that mark something.
const TEXT_CONTRAST = 4.5;
const MARK_CONTRAST = 3;

/**
 * Works out the screen's colors from the terminal's.
 * @param colors what the terminal said its colors are, or null when it didn't answer. A color it
 * left out, or gave in a form that can't be read, comes from the neutral colors.
 * @param mode whether the terminal's theme is dark or light, which picks the neutral colors; dark
 * when it's not known.
 * @returns the theme. Text keeps a contrast of 4.5 and marks one of 3 against what they're drawn
 * on, as far as the terminal's own text color allows: a theme whose colors already read well is
 * used as it is.
 */
export function themeFrom(colors: TerminalColors | null, mode: Mode): Theme {
  const base = baseFrom(colors, NEUTRAL[mode ?? "dark"]);
  const { background: bg, text } = base;
  const tint = (t: number) => mix(bg, text, t);
  const [row, line] = [tint(0.08), tint(0.18)];
  // Marks are drawn on the background and the current row. Muted text and the accent, which marks
  // a count of new PRs, are drawn on a selected button too, whose fill, the line color, is the
  // strongest any text is drawn on.
  const onRows = [bg, row];
  const onButtons = [bg, row, line];
  const readable = (color: string, ratio: number, fills = onRows) =>
    towardContrast(color, text, fills, ratio);
  const accent = readable(base.blue, MARK_CONTRAST, onButtons);
  const { strong, strongHover, onStrong } = strongButton(bg, text, accent);
  return {
    background: "transparent",
    text,
    seen: readable(mix(text, bg, 0.2), TEXT_CONTRAST, onButtons),
    muted: readable(mix(text, bg, 0.45), TEXT_CONTRAST, onButtons),
    border: tint(0.28),
    line,
    row,
    field: tint(0.12),
    accent,
    bot: readable(base.magenta, MARK_CONTRAST),
    bad: readable(base.red, MARK_CONTRAST),
    warn: readable(base.yellow, MARK_CONTRAST),
    good: readable(base.green, MARK_CONTRAST),
    orange: readable(REX.orange, MARK_CONTRAST),
    pink: readable(REX.pink, MARK_CONTRAST),
    violet: readable(REX.violet, MARK_CONTRAST),
    strong,
    strongHover,
    onStrong,
  };
}

// A strong button's fills, tints of the accent, and its text, the text or background color,
// whichever reads better. The fills are tinted less until the text reads as well as text should,
// or as well as the terminal's own text does on its background, if that's less.
function strongButton(bg: string, text: string, accent: string) {
  const target = Math.min(TEXT_CONTRAST, contrast(text, bg));
  const at = (tint: number) => {
    // Under the pointer, tinted half as much again: 0.5 for 0.35.
    const fills = [mix(bg, accent, tint), mix(bg, accent, tint * 1.43)] as const;
    const on = bestOf([text, bg], fills);
    return { strong: fills[0], strongHover: fills[1], onStrong: on, worst: worstOn(on, fills) };
  };
  const tints = [0.35, 0.3, 0.25, 0.2, 0.15, 0.1, 0.05, 0];
  const best = tints.map(at).find(({ worst }) => worst >= target) ?? at(0);
  const { worst: _, ...button } = best;
  return button;
}

const worstOn = (color: string, fills: readonly string[]) =>
  Math.min(...fills.map((fill) => contrast(color, fill)));

// The terminal's colors, each one it doesn't give taken from the neutral ones.
function baseFrom(colors: TerminalColors | null, neutral: Base): Base {
  const pick = (given: string | null | undefined, fallback: string) => hex(given) ?? fallback;
  const slot = (name: keyof typeof SLOT) => pick(colors?.palette[SLOT[name]], neutral[name]);
  return {
    background: pick(colors?.defaultBackground, neutral.background),
    text: pick(colors?.defaultForeground, neutral.text),
    blue: slot("blue"),
    magenta: slot("magenta"),
    red: slot("red"),
    yellow: slot("yellow"),
    green: slot("green"),
  };
}

type Rgb = readonly [number, number, number];

// A color as #rrggbb, from #rgb or #rrggbb, or null when it's neither.
function hex(color: string | null | undefined): string | null {
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(color ?? "");
  if (short)
    return `#${short
      .slice(1)
      .map((c) => c + c)
      .join("")}`.toLowerCase();
  return /^#[0-9a-f]{6}$/i.test(color ?? "") ? (color as string).toLowerCase() : null;
}

const channel = (color: string, at: number) => Number.parseInt(color.slice(at, at + 2), 16);
const rgb = (color: string): Rgb => [channel(color, 1), channel(color, 3), channel(color, 5)];

const toHex = (channels: Rgb) =>
  `#${channels.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/**
 * A color part of the way from one color to another.
 * @param from the color at 0.
 * @param to the color at 1.
 * @param t how far along, from 0 to 1.
 * @returns the color between them, as #rrggbb.
 */
export function mix(from: string, to: string, t: number) {
  const [a, b] = [rgb(from), rgb(to)];
  const at = (i: 0 | 1 | 2) => a[i] + (b[i] - a[i]) * t;
  return toHex([at(0), at(1), at(2)]);
}

// How bright a color looks, as WCAG measures it.
function luminance(color: string) {
  const linear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = rgb(color);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/**
 * The contrast between two colors, as WCAG measures it.
 * @returns from 1, for the same color, to 21, for black and white.
 */
export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

// The color, moved toward the text color only as far as it takes to reach the contrast against
// each fill. The text color itself is as far as it goes.
function towardContrast(color: string, text: string, fills: readonly string[], ratio: number) {
  for (let step = 0; step <= 20; step++) {
    const moved = mix(color, text, step / 20);
    if (fills.every((fill) => contrast(moved, fill) >= ratio)) return moved;
  }
  return text;
}

// Of two colors, the one with more contrast against the fill it contrasts least with.
function bestOf([a, b]: readonly [string, string], fills: readonly string[]) {
  return worstOn(a, fills) >= worstOn(b, fills) ? a : b;
}
