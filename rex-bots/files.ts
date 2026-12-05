// The files the bots and their skill are in, and the one that remembers when each bot started.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { readJson } from "../shared/program.ts";
import { parseBots } from "./bot.ts";
import EXAMPLE from "./example/check-github.md" with { type: "text" };
import { Runs } from "./schedule.ts";
import SKILL from "./skill/SKILL.md" with { type: "text" };

// Where Claude looks for skills, and where other agents do.
const SKILL_FOLDERS = [".claude/skills/rex-bots", ".agents/skills/rex-bots"];

const botsFolder = (home: string) => join(home, ".config/rex-bots");
const runsPath = (home: string) => join(home, ".local/state/rex-bots/runs.json");

export function makeBotsFolder(home: string) {
  mkdirSync(botsFolder(home), { recursive: true });
  return botsFolder(home);
}

export function readBots(home: string) {
  const folder = botsFolder(home);
  if (!existsSync(folder)) return [];
  const names = readdirSync(folder).filter((name) => name.endsWith(".md"));
  const files = names
    .sort()
    .map((file) => ({ file, text: readFileSync(join(folder, file), "utf8") }));
  return parseBots(files, home);
}

export const addExample = (home: string) =>
  writeFileSync(join(makeBotsFolder(home), "check-github.md"), EXAMPLE, { flag: "wx" });

export function installSkill(home: string) {
  for (const folder of SKILL_FOLDERS) {
    mkdirSync(join(home, folder), { recursive: true });
    writeFileSync(join(home, folder, "SKILL.md"), SKILL);
  }
}

// When the file can't be read, every bot waits for its next time, as a new one does.
export function readRuns(home: string): Runs {
  const path = runsPath(home);
  return (existsSync(path) && readJson(Runs, readFileSync(path, "utf8"))) || {};
}

export function saveRuns(home: string, runs: Runs) {
  const path = runsPath(home);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.${process.pid}.tmp`, JSON.stringify(runs));
  renameSync(`${path}.${process.pid}.tmp`, path);
}
