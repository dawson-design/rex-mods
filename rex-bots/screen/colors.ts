// A bot's own color in the list: the one its file chooses, or one picked from its file's name. The
// list draws it as the stripe down the left edge of the bot's row (list.tsx).

import type { COLOR } from "../../shared/screen/parts.tsx";
import { BOT_COLORS, type BotColor } from "../bot.ts";

/**
 * The theme's color for each of a bot's colors: Rex's own three, and the terminal's blue, green
 * and yellow, each made readable on its background.
 */
export const SHADE: Readonly<Record<BotColor, keyof typeof COLOR>> = {
  orange: "orange",
  pink: "pink",
  violet: "violet",
  blue: "accent",
  green: "good",
  yellow: "warn",
};

/**
 * The color a bot is shown in: the one its file chooses, or one picked from its file's name, so
 * the same bot always gets the same one.
 * @param file the bot's file name, such as "check-github.md".
 * @param chosen the bot's color setting, or auto for a file that doesn't choose, or can't be read.
 */
export function colorFor(file: string, chosen: BotColor | "auto"): BotColor {
  return chosen === "auto" ? (BOT_COLORS[hash(file) % BOT_COLORS.length] as BotColor) : chosen;
}

// FNV-1a: small, and spreads names that differ by a letter.
function hash(text: string) {
  let hash = 0x811c9dc5;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  return hash >>> 0;
}
