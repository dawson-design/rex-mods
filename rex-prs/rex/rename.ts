// Carries a person over from github-prs, as this list was called up to 1.0.0, to rex-prs: its
// settings and marks folders, and what github-prs added to Rex's config. main.tsx moves the
// folders before it reads the settings, and start.tsx moves what's in Rex's config before the
// list asks whether it's added.

import { existsSync, renameSync } from "node:fs";
import { join } from "node:path";
import { errorCode, Failure, type Run } from "../../shared/program.ts";
import { type Mod, renameAddon } from "../../shared/rex/addon.ts";
import ADDON_0_1_0 from "./github-prs-0.1.0.lua" with { type: "text" };
import ADDON_1_0_0 from "./github-prs-1.0.0.lua" with { type: "text" };

/** The list as github-prs, with the file its last version, 1.0.0, added to Rex's config. */
export const GITHUB_PRS: Mod = { name: "github-prs", label: "GitHub PRs", lua: ADDON_1_0_0 };

// github-prs.lua as each released version wrote it, which holds no changes of the person's.
const SHIPPED = [ADDON_0_1_0, ADDON_1_0_0];

// Under home, where github-prs kept each folder, and where rex-prs keeps it.
const FOLDERS = [
  [".config/github-prs", ".config/rex-prs"],
  [".local/state/github-prs", ".local/state/rex-prs"],
] as const;

/**
 * Moves github-prs's settings and marks folders to rex-prs's. Each moves only when rex-prs has no
 * folder there yet, so nothing of rex-prs's is ever replaced.
 * @param home the home folder.
 * @returns the old folders it moved, under home.
 * @throws Failure, naming both folders, when one can't be moved.
 */
export function moveOldFolders(home: string): string[] {
  const moved: string[] = [];
  for (const [old, now] of FOLDERS) {
    const [from, to] = [join(home, old), join(home, now)];
    if (!existsSync(from) || existsSync(to)) continue;
    try {
      renameSync(from, to);
    } catch (e) {
      throw new Failure(`~/${old} couldn't be moved to ~/${now} (${errorCode(e)}).`);
    }
    moved.push(old);
  }
  return moved;
}

// What moving github-prs's place in Rex's config came to. none: github-prs wasn't added.
type Renamed =
  | Readonly<{ kind: "none" }>
  | Readonly<{ kind: "moved"; kept: string | null }>
  | Readonly<{ kind: "failed"; error: unknown }>;

/**
 * Moves github-prs's place in Rex's config to rex-prs, once, however often it's asked.
 * @param run runs rex.
 * @param mod rex-prs, with the file it adds to Rex's config.
 * @returns a function that resolves with what came of it, and never rejects.
 */
export function renamer(run: Run, mod: Mod) {
  let renaming: Promise<Renamed> | null = null;
  return () => {
    renaming ??= renameAddon(run, GITHUB_PRS, mod, SHIPPED).then(
      (done): Renamed => (done ? { kind: "moved", kept: done.kept } : { kind: "none" }),
      (error: unknown): Renamed => ({ kind: "failed", error }),
    );
    return renaming;
  };
}

/**
 * What to tell the person once github-prs's place in Rex's config has moved to rex-prs.
 * @param kept the copy of github-prs.lua that was kept, as it held their changes, or null.
 */
export function movedMessage(kept: string | null) {
  const moved = "github-prs is now rex-prs, so Rex's config loads rex-prs.lua in its place.";
  return kept ? `${moved} github-prs.lua had changes of yours, saved as ${kept}.` : moved;
}
