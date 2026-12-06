// Marks the list's own tab in Rex while something stops bots from starting.

import type { CliRenderer } from "@opentui/core";

export type Report = (status: Parameters<CliRenderer["setProgramStatus"]>[0]) => void;
type TabStatus = Readonly<{ state: "idle" | "error"; app: "rex-bots"; message?: string }>;

// Rex refuses a message with a control character or more than 2048 bytes, and OpenTUI throws on
// one. A bot's name comes from a file and Rex's errors from its output, so either can have one,
// or a character that hides or reorders text, such as a zero-width space or a bidi override.
// Those go too, as github-prs/untrusted.ts drops them from its tabs.
const HIDDEN = /[\p{C}\p{Variation_Selector}\s]+/gu;
const MAX_LENGTH = 500; // characters, each at most 4 bytes
function oneLine(text: string) {
  const characters = Array.from(text.replace(HIDDEN, " ").trim());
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
