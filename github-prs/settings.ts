// The list's settings, from ~/.config/github-prs/settings.json:
//   { "host": "ghe.example.com", "checkouts": ["~/src"],
//     "agents": [{ "command": ["codex"], "selected": true }] }

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOST_NAME = new RegExp(`^${LABEL}(?:\\.${LABEL})+$`);
const HOST_ERROR = `"host" must be a host name, such as github.com or ghe.example.com.`;
const AGENTS_ERROR = `"agents" must be a list such as [{ "command": ["codex"], "selected": true }].`;
const CHECKOUTS_ERROR = `"checkouts" must be a list of folders that start with / or ~/.`;

const Command = z
  .tuple([z.string(AGENTS_ERROR).min(1, AGENTS_ERROR)], z.string(AGENTS_ERROR), AGENTS_ERROR)
  .readonly();

const Choice = z.object(
  { command: Command, selected: z.boolean(AGENTS_ERROR).default(true) },
  AGENTS_ERROR,
);

// host: the GitHub host to list, null when it hasn't been chosen. agents: the coding agents to
// choose from, empty until the person has. checkouts: the folders that hold each repo's clone, at
// <folder>/<repo name>.
const Settings = z.object(
  {
    host: z
      .string(HOST_ERROR)
      .trim()
      .toLowerCase()
      .regex(HOST_NAME, HOST_ERROR)
      .nullable()
      .default(null),
    agents: z.array(Choice, AGENTS_ERROR).default([]),
    checkouts: z
      .array(z.string(CHECKOUTS_ERROR).regex(/^~?\//, CHECKOUTS_ERROR), CHECKOUTS_ERROR)
      .default([]),
  },
  "The settings must be an object.",
);
export type Settings = Readonly<z.infer<typeof Settings>>;
export type LoadedSettings = Readonly<
  { ok: true; settings: Settings } | { ok: false; error: string }
>;

export function parseSettings(value: unknown, home: string): LoadedSettings {
  const { data, error } = Settings.safeParse(value);
  if (!data) return { ok: false, error: error?.issues[0]?.message ?? "unknown error" };
  const checkouts = data.checkouts.map((folder) => folder.replace(/^~/, () => home));
  return { ok: true, settings: { ...data, checkouts } };
}

export function settingsFile(path: string, home: string) {
  const read = (): unknown => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {});
  return {
    load(): LoadedSettings {
      try {
        return parseSettings(read(), home);
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
    save(changes: Partial<Settings>) {
      const settings = { ...z.record(z.string(), z.unknown()).parse(read()), ...changes };
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${JSON.stringify(settings, null, 2)}\n`);
    },
  };
}
