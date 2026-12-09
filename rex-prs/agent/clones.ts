// Finds a repo's clone in the home folder when it isn't in any of the folders the settings list.

import { readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Run } from "../../shared/program.ts";
import { shortRepo } from "../pulls/pull.ts";
import { NO_HOOKS, remoteRepo } from "./review.ts";

// A clone found outside the settings' folders. folder: the one that holds it, which the list
// offers to add to them.
export type Clone = Readonly<{ path: string; folder: string }>;

export type Searcher = Readonly<{ run: Run; home: string; host: string }>;

// How many folders down from the home folder a clone can be, as in ~/a/b/c/d/<repo>.
export const SEARCH_DEPTH = 5;

// How many folders the search reads before it gives up.
const MOST_READ = 5000;

// The folders in the home folder that macOS asks the person's leave to read, which a search must
// not ask for.
const PROTECTED = new Set([
  "Applications",
  "Desktop",
  "Documents",
  "Downloads",
  "Library",
  "Movies",
  "Music",
  "Pictures",
  "Public",
]);

type Visit = Readonly<{ path: string; depth: number }>; // depth: how far down from the home folder
type Listing = Readonly<{ folders: readonly string[]; repo: boolean }>;

const isProtected = (name: string, depth: number) => depth === 1 && PROTECTED.has(name);

// Hidden folders and node_modules hold no clones of the person's own.
const searched = (name: string, depth: number) =>
  depth < SEARCH_DEPTH && !name.startsWith(".") && name !== "node_modules";

// Whether path is a clone of repo, with its origin on the host. Hooks are off, so a clone's own
// config can't run anything.
export async function isClone(
  { run, host }: Pick<Searcher, "run" | "host">,
  path: string,
  repo: string,
) {
  const origin = await run(["git", "-C", path, ...NO_HOOKS, "remote", "get-url", "origin"]);
  return origin.code === 0 && remoteRepo(origin.stdout, host) === repo;
}

// Breadth first, so the clone nearest the home folder is found, in the same order every time.
// null when there's none within SEARCH_DEPTH, or none in the first MOST_READ folders.
export async function searchHome(searcher: Searcher, repo: string): Promise<Clone | null> {
  const queue: Visit[] = [{ path: searcher.home, depth: 0 }];
  for (let read = 0; read < MOST_READ; read++) {
    const next = queue.shift();
    if (!next) return null;
    const found = await visit(searcher, repo, next, queue);
    if (found) return found;
  }
  return null;
}

// Checks the folders in one for the clone, and queues the ones to search. A clone's folders
// aren't searched, as clones are seldom kept inside one another, except the home folder's, as
// some people keep their dotfiles in a clone there.
async function visit(searcher: Searcher, repo: string, { path, depth }: Visit, queue: Visit[]) {
  const listing = await list(path);
  if (!listing || (listing.repo && depth > 0)) return null;
  for (const name of listing.folders) {
    const child = { path: join(path, name), depth: depth + 1 };
    if (isProtected(name, child.depth)) continue;
    if (name === shortRepo(repo) && (await isClone(searcher, child.path, repo))) {
      return { path: child.path, folder: path };
    }
    if (searched(name, child.depth)) queue.push(child);
  }
  return null;
}

// The folders in path by name, not following links, and whether path is a clone. A worktree's
// .git is a file. null when path can't be read, which the search passes over.
async function list(path: string): Promise<Listing | null> {
  try {
    const entries = await readdir(path, { withFileTypes: true });
    const folders = entries.filter((entry) => entry.isDirectory()).map(({ name }) => name);
    return { folders: folders.sort(), repo: entries.some(({ name }) => name === ".git") };
  } catch {
    return null;
  }
}
