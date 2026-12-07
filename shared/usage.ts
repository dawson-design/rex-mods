// What every mod's program answers to --help, --version, and arguments it doesn't know.

import { VERSION } from "./version.ts";

// code: the program's exit status. A 0 goes to stdout, and anything else to stderr.
export type Answer = Readonly<{ text: string; code: number }>;

const HELP = ["--help", "-h"];

// usage: the lines --help prints. null when there are no arguments, so the program goes on.
export function answerFlags(name: string, usage: string, args: readonly string[]): Answer | null {
  if (args.length === 0) return null;
  const only = args.length === 1 ? args[0] : null;
  if (only && HELP.includes(only)) return { text: usage, code: 0 };
  if (only === "--version") return { text: `${name} ${VERSION}`, code: 0 };
  return { text: usage, code: 2 };
}

// Prints the answer where a shell expects it, and ends the program.
export function give({ text, code }: Answer): never {
  (code === 0 ? console.log : console.error)(text);
  process.exit(code);
}
