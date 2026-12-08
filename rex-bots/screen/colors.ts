// A bot's own color in the list: the one its file chooses, or one picked from its file's name. The
// list draws it as the stripe down the left edge of the bot's row (list.tsx, shared/screen/stripe.ts).

import { pickColor, type StripeColor } from "../../shared/screen/stripe.ts";

/**
 * The color a bot is shown in: the one its file chooses, or one picked from its file's name, so
 * the same bot always gets the same one.
 * @param file the bot's file name, such as "check-github.md".
 * @param chosen the bot's color setting, or auto for a file that doesn't choose, or can't be read.
 */
export function colorFor(file: string, chosen: StripeColor | "auto"): StripeColor {
  return chosen === "auto" ? pickColor(file) : chosen;
}
