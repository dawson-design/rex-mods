// The settings file, which holds what the list can't work out for itself.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseSettings } from "./logic/settings.js";

export function settingsFile(path, home) {
  const read = () => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : {});
  return {
    load() {
      try { return parseSettings(read(), home); }
      catch (e) { return { ok: false, error: e.message }; }
    },
    saveHost(host) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, `${JSON.stringify({ ...read(), host }, null, 2)}\n`);
    },
  };
}
