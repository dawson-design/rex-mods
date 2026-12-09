// The list's settings, from ~/.config/rex-prs/settings.json:
//   { "host": "ghe.example.com", "checkouts": ["~/src"], "agent": "codex" }
// The agent's names are in shared/agents/agents.ts.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { type Agent, AgentSetting } from "../shared/agents/agents.ts";
import { Failure } from "../shared/program.ts";

const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOST_NAME = new RegExp(`^${LABEL}(?:\\.${LABEL})+$`);
const HOST_ERROR = `"host" must be a host name, such as github.com or ghe.example.com.`;
const CHECKOUTS_ERROR = `"checkouts" must be a list of folders that start with / or ~/.`;

// host: the GitHub host to list, null when it hasn't been chosen. checkouts: the folders that
// hold each repo's clone, at <folder>/<repo name>. agent: the agent that works on PRs, Claude
// unless the settings choose another.
const Settings = z.object(
  {
    host: z
      .string(HOST_ERROR)
      .trim()
      .toLowerCase()
      .regex(HOST_NAME, HOST_ERROR)
      .nullable()
      .default(null),
    checkouts: z
      .array(z.string(CHECKOUTS_ERROR).regex(/^~?\//, CHECKOUTS_ERROR), CHECKOUTS_ERROR)
      .default([]),
    agent: AgentSetting,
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
  function load(): LoadedSettings {
    try {
      return parseSettings(read(), home);
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return {
    load,
    // Read from the file each time, so folders added while the list is open count.
    checkouts(): readonly string[] {
      const loaded = load();
      if (!loaded.ok) throw new Failure(`${path} is not valid: ${loaded.error}`);
      return loaded.settings.checkouts;
    },
    // Read each time too, so an agent chosen while the list is open is the one that starts.
    agent(): Agent {
      const loaded = load();
      if (!loaded.ok) throw new Failure(`${path} is not valid: ${loaded.error}`);
      return loaded.settings.agent;
    },
    saveHost(host: string) {
      const settings = { ...z.record(z.string(), z.unknown()).parse(read()), host };
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${JSON.stringify(settings, null, 2)}\n`);
    },
    // Adds a folder to checkouts, as ~/… when it's in the home folder, unless it's there already.
    addCheckout(folder: string) {
      const loaded = load();
      if (!loaded.ok) throw new Failure(`${path} is not valid: ${loaded.error}`);
      if (loaded.settings.checkouts.includes(folder)) return;
      const raw = z.record(z.string(), z.unknown()).parse(read());
      const listed = z.array(z.string()).parse(raw.checkouts ?? []);
      const settings = { ...raw, checkouts: [...listed, withTilde(folder, home)] };
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${JSON.stringify(settings, null, 2)}\n`);
    },
  };
}

// A folder as ~/… when it's in the home folder, as the settings write it.
export const withTilde = (folder: string, home: string) =>
  folder.startsWith(`${home}/`) ? `~${folder.slice(home.length)}` : folder;
