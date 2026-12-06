// What every mod's program answers to --help, --version, and arguments it doesn't know.

import { VERSION } from "./version.ts";

// code: the program's exit status. A 0 goes to stdout, and anything else to stderr.
export type Answer = Readonly<{ text: string; code: number }>;

const HELP = ["--help", "-h"];

// The answer to a program's arguments when they don't start it. name: the program, which
// --version prints before the version. usage: the lines --help prints. args: the arguments,
// without the program's own path. Returns null for no arguments, so the program goes on; the
// usage with code 0 for a lone --help or -h; "name version" with code 0 for a lone --version;
// and the usage with code 2 for anything else, such as an unknown flag or more than one.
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
