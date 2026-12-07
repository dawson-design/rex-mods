// Tests moving github-prs's settings and marks folders to rex-prs's, in rex/rename.ts.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { moveOldFolders } from "./rex/rename.ts";

let home: string;
const at = (path: string) => join(home, path);
const write = (path: string, text: string) => {
  mkdirSync(dirname(at(path)), { recursive: true });
  writeFileSync(at(path), text);
};
const read = (path: string) => readFileSync(at(path), "utf8");

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "rex-prs-rename-"));
});
afterEach(() => rmSync(home, { recursive: true }));

describe("github-prs's folders", () => {
  it("move to rex-prs's, settings and marks alike", () => {
    write(".config/github-prs/settings.json", `{ "host": "github.com" }`);
    write(".local/state/github-prs/github.com.json", "{}");
    expect(moveOldFolders(home)).toEqual([".config/github-prs", ".local/state/github-prs"]);
    expect(read(".config/rex-prs/settings.json")).toBe(`{ "host": "github.com" }`);
    expect(read(".local/state/rex-prs/github.com.json")).toBe("{}");
    expect(existsSync(at(".config/github-prs"))).toBe(false);
  });

  it("stay where they are when rex-prs has its own already", () => {
    write(".config/github-prs/settings.json", "old");
    write(".config/rex-prs/settings.json", "new");
    expect(moveOldFolders(home)).toEqual([]);
    expect(read(".config/rex-prs/settings.json")).toBe("new");
    expect(read(".config/github-prs/settings.json")).toBe("old");
  });

  it("are left alone when there are none", () => {
    expect(moveOldFolders(home)).toEqual([]);
    expect(existsSync(at(".config/rex-prs"))).toBe(false);
  });

  it("say which can't move, and why", () => {
    write(".config/github-prs/settings.json", "old");
    chmodSync(at(".config"), 0o555);
    try {
      expect(() => moveOldFolders(home)).toThrow(
        "~/.config/github-prs couldn't be moved to ~/.config/rex-prs (EACCES).",
      );
    } finally {
      chmodSync(at(".config"), 0o755);
    }
  });
});
