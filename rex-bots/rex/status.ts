// Marks the list's own tab in Rex while something stops bots from starting.

import type { CliRenderer } from "@opentui/core";

export type Report = (status: Parameters<CliRenderer["setProgramStatus"]>[0]) => void;
type TabStatus = Readonly<{ state: "idle" | "error"; app: "rex-bots"; message?: string }>;

// Rex refuses a message with a control character or more than 2048 bytes, and OpenTUI throws on
// one. A bot's name comes from a file and Rex's errors from its output, so either can have one,
// or a format character that hides or reorders text, such as a zero-width space or a bidi
// override. Those go too, as do variation selectors, which hide text after a letter. Inside an
// emoji, a zero-width joiner, a variation selector and a flag's tags are part of what it shows,
// so they stay. Private-use icons and characters newer than the runtime's tables stay too. Tags
// are invisible copies of ASCII, so they stay only after a black flag, as a subdivision's code:
// three to seven lowercase letters and digits.
const FLAG = String.raw`\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{3,7}\u{E007F}`;
const PICTOGRAPH = String.raw`(?:${FLAG}|\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|[\u{FE0E}\u{FE0F}]\u{20E3}?)?)`;
const EMOJI = String.raw`${PICTOGRAPH}(?:\u{200D}${PICTOGRAPH})*|[0-9#*]\u{FE0F}\u{20E3}`;
const HIDDEN = String.raw`[\p{Cc}\p{Cf}\p{Cs}\p{Variation_Selector}\s]+`;
const SHOWN = new RegExp(`(${EMOJI})|${HIDDEN}`, "gu"); // an emoji, kept, or hidden text
const MAX_LENGTH = 500; // characters, each at most 4 bytes
function oneLine(text: string) {
  const shown = text.replace(SHOWN, (_hidden, emoji?: string) => emoji ?? " ");
  const characters = Array.from(shown.trim());
  if (characters.length <= MAX_LENGTH) return characters.join("");
  return `${characters.slice(0, MAX_LENGTH - 1).join("")}…`;
}

// Rex picks the tab's icon from `app`.
export const tabStatus = (problem: string | null): TabStatus =>
  problem
    ? { state: "error", app: "rex-bots", message: oneLine(problem) }
    : { state: "idle", app: "rex-bots" };

// Rex marks the tab until the person looks at it, so a status is sent only when it changes.
export function changesOnly(report: Report) {
  let last: TabStatus | null = null;
  return (status: TabStatus) => {
    if (last?.state === status.state && last.message === status.message) return;
    last = status;
    report(status);
  };
}
