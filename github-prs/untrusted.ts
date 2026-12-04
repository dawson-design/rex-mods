// A PR's title is its author's text. One line with no backticks keeps it inside its quote in a
// prompt. Dropping every control, format, private-use and unassigned character, and the
// variation selectors, keeps it from carrying text the list does not show.
const HIDDEN = /[\p{C}\p{Variation_Selector}]/gu;

export const untrusted = (text: string) =>
  text
    .replace(HIDDEN, " ")
    .replace(/[\s`]+/g, " ")
    .trim();
