// The files the bots are in, and the one that remembers when each last started.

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
import { Runs } from "./schedule.ts";

const botsFolder = (home: string) => `${home}/.config/rex-bots`;
const runsPath = (home: string) => `${home}/.local/state/rex-bots/runs.json`;

export function readBots(home: string) {
  const folder = botsFolder(home);
  if (!existsSync(folder)) return [];
  const names = readdirSync(folder).filter((name) => name.endsWith(".md"));
  const files = names
    .sort()
    .map((file) => ({ file, text: readFileSync(join(folder, file), "utf8") }));
  return parseBots(files, home);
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
