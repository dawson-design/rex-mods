// The seen and acked marks, in a file that every open list shares. Each change starts from
// what the file says now, so two lists don't undo each other's marks.

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseStoredMarks } from "./logic/feed.js";

export function marksFile(path) {
  // Marks that can't be read are copied aside before anything is saved over them.
  function load() {
    const { marks, intact } = parseStoredMarks(existsSync(path) ? readFileSync(path, "utf8") : null, null);
    if (!intact) copyFileSync(path, `${path}.unreadable-${Date.now()}`);
    return marks;
  }

  function update(change) {
    const marks = change(load());
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.${process.pid}.tmp`, JSON.stringify(marks));
    renameSync(`${path}.${process.pid}.tmp`, path);
    return marks;
  }

  return { exists: () => existsSync(path), load, update };
}
