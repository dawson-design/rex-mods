// The seen and acked marks, in a file that every open list shares. Each change starts from
// what the file says now, so two lists don't undo each other's marks.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import { readJson } from "../../shared/program.ts";
import { Instant, type Mark, type Marks, type Pull } from "./pull.ts";

const MAX_MARKS = 2000;

export function status(item: Pull, marks: Marks) {
  const mark = marks[item.id];
  return mark?.at === item.updatedAt ? mark.state : "new";
}
export const isNew = (item: Pull, marks: Marks) => status(item, marks) === "new";

export const markItems = (marks: Marks, items: readonly Pull[], state: Mark["state"]): Marks => ({
  ...marks,
  ...Object.fromEntries(items.map(({ id, updatedAt }) => [id, { at: updatedAt, state }])),
});

// A mark outlives any refresh that misses its PR (a search limit, a bad response). The file
// stays bounded by dropping the marks with the oldest activity; listed PRs keep theirs.
export function forgetStale(marks: Marks, items: readonly Pull[]): Marks {
  const shown = new Set<string>(items.map(({ id }) => id));
  const listed = Object.entries(marks).filter(([id]) => shown.has(id));
  const others = Object.entries(marks)
    .filter(([id]) => !shown.has(id))
    .sort(([, a], [, b]) => b.at.localeCompare(a.at));
  const room = Math.max(0, MAX_MARKS - listed.length);
  return Object.fromEntries([...listed, ...others.slice(0, room)]);
}

const StoredMark = z.object({ at: Instant, state: z.enum(["seen", "done"]) });

// Marks that can't be read are left out, which shows their PRs as new, and intact is false.
export function parseMarks(text: string): { marks: Marks; intact: boolean } {
  const stored = readJson(z.record(z.string(), z.unknown()), text);
  if (!stored) return { marks: {}, intact: false };
  const marks = Object.entries(stored).flatMap(([id, value]) => {
    const { data } = StoredMark.safeParse(value);
    return data ? [[id, data] as const] : [];
  });
  return { marks: Object.fromEntries(marks), intact: marks.length === Object.keys(stored).length };
}

export type MarksFile = ReturnType<typeof marksFile>;

export function marksFile(path: string) {
  // Marks that can't be read are copied aside before anything is saved over them.
  function load(): Marks {
    if (!existsSync(path)) return {};
    const { marks, intact } = parseMarks(readFileSync(path, "utf8"));
    if (!intact) copyFileSync(path, `${path}.unreadable-${Date.now()}`);
    return marks;
  }

  function update(change: (marks: Marks) => Marks): Marks {
    const marks = change(load());
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.${process.pid}.tmp`, JSON.stringify(marks));
    renameSync(`${path}.${process.pid}.tmp`, path);
    return marks;
  }

  return { exists: () => existsSync(path), load, update };
}
