// The colored stripe down the left edge of a row, in both mods' lists: a bot's color in rex-bots,
// a repo's in rex-prs. The colors are Rex's own three and the terminal's blue, green and yellow,
// each made readable on the terminal's background by the theme (theme.ts).

import type { BorderCharacters } from "@opentui/core";
import type { COLOR } from "./parts.tsx";

/** The colors a stripe can be. */
export const STRIPE_COLORS = ["orange", "pink", "violet", "blue", "green", "yellow"] as const;
export type StripeColor = (typeof STRIPE_COLORS)[number];

/** The theme's color for each stripe color. */
export const SHADE: Readonly<Record<StripeColor, keyof typeof COLOR>> = {
  orange: "orange",
  pink: "pink",
  violet: "violet",
  blue: "accent",
  green: "good",
  yellow: "warn",
};

/** A left border drawn as a stripe a quarter of a cell wide; give it the row's color. */
export const STRIPE: BorderCharacters = {
  topLeft: "▎",
  topRight: "▎",
  bottomLeft: "▎",
  bottomRight: "▎",
  horizontal: "▎",
  vertical: "▎",
  topT: "▎",
  bottomT: "▎",
  leftT: "▎",
  rightT: "▎",
  cross: "▎",
};

/**
 * A stripe color picked from a name, the same for the same name every time, and spread across
 * all the colors for names that differ by a letter.
 * @param name what the row stands for, such as a bot's file name or a repo's owner/name.
 */
export const pickColor = (name: string): StripeColor =>
  STRIPE_COLORS[hash(name) % STRIPE_COLORS.length] as StripeColor;

// FNV-1a: small, and spreads names that differ by a letter.
function hash(text: string) {
  let hash = 0x811c9dc5;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  return hash >>> 0;
}
