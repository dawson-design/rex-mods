// Runs the whole list with a pretend rex and clock.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestRenderer } from "@opentui/core/testing";
import type { Run } from "../shared/program.ts";
import { start } from "./start.tsx";

// December 2026: the 4th is a Friday.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);

let now: Date;
let home: string;
let rex: {
  apps: number;
  tabs: Record<string, string>;
  error?: string;
  starting?: PromiseWithResolvers<void>;
};
let calls: (readonly string[])[];
let check: () => unknown;
let screen: Awaited<ReturnType<typeof createTestRenderer>>;

const run: Run = async (argv) => {
  calls.push(argv);
  const command = argv.join(" ");
  const ok = (value: unknown) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
  if (command.startsWith("rex client ls")) {
    const app = { info: { kind: "app" }, connection_state: "connected" };
    const cli = { info: { kind: "cli" }, connection_state: "connected" };
    return ok({ clients: [cli, ...Array(rex.apps).fill(app)] });
  }
  if (command.startsWith("rex window ls")) {
    const windows = Object.keys(rex.tabs).map((label) => ({
      window_id: `window:${label}`,
      label,
      layers: [{ blocks: [{ block_id: label }] }],
    }));
    return ok({ windows });
  }
  if (command.endsWith("program_status")) {
    const state = rex.tabs[argv[4] ?? ""];
    return ok({ records: [{ state, effective_app: "claude-code" }] });
  }
  if (command === "rex config check --json") return ok({ path: inHome("rex/init.lua") });
  if (rex.starting) {
    rex.starting.resolve();
    return new Promise(() => {}); // never finishes
  }
  if (rex.error) return { code: 1, stdout: "", stderr: rex.error };
  return ok({});
};

const inHome = (path: string) => join(home, path);
const read = (path: string) => readFileSync(inHome(path), "utf8");
const writeBot = (file: string, text: string) =>
  writeFileSync(inHome(`.config/rex-bots/${file}`), text);
const bot = (name: string, schedule = "0 9 * * 1-5") =>
  `---\nname: ${name}\nschedule: "${schedule}"\nfolder: ~/work\n---\nCheck my PRs.\n`;

async function open({ addable = false } = {}) {
  screen = await createTestRenderer({ width: 100, height: 30 });
  const every = (act: () => unknown) => {
    check = act;
    return () => {};
  };
  await start({
    renderer: screen.renderer,
    run,
    home,
    claude: "/bin/claude",
    now: () => now,
    every,
    addable,
  });
}
const frame = async () => {
  await screen.flush();
  return screen.captureCharFrame();
};
async function click(text: string) {
  const lines = (await frame()).split("\n");
  const y = lines.findIndex((line) => line.includes(text));
  await screen.mockMouse.click(lines[y]?.indexOf(text) ?? -1, y);
  await Bun.sleep(5); // lets the pretend rex's answers arrive
}
// What the list does when this time comes.
async function checkAt(time: Date) {
  now = time;
  calls = [];
  await check();
}
const started = () =>
  calls.filter(([, noun, verb]) => noun === "window" && verb === "new").map(([, , , name]) => name);

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "rex-bots-"));
  mkdirSync(join(home, ".config/rex-bots"), { recursive: true });
  [now, rex, calls] = [at(4, 8), { apps: 1, tabs: {} }, []];
  writeBot("github.md", bot("Check GitHub"));
  await open();
});
afterEach(() => {
  screen.renderer.destroy();
  rmSync(home, { recursive: true });
});

describe("a bot", () => {
  it("opens Claude in its own tab when it's due, and leaves you where you are", async () => {
    await checkAt(at(4, 8, 59));
    expect(started()).toEqual([]);
    await checkAt(at(4, 9));
    const call = calls.find(([, noun, verb]) => noun === "window" && verb === "new");
    expect(call?.slice(3, 6)).toEqual(["Check GitHub", "--cwd", `${home}/work`]);
    expect(call).toContain("--focus=false");
    expect(call?.slice(-5, -2)).toEqual([
      "/bin/claude",
      "--append-system-prompt",
      expect.stringContaining("rex-bots skill"),
    ]);
    expect(call?.slice(-2)).toEqual(["--", "Check my PRs."]);
  });

  it("waits while no Rex app is open, then runs once", async () => {
    rex.apps = 0;
    await checkAt(at(4, 9));
    expect(started()).toEqual([]);
    rex.apps = 1;
    await checkAt(at(8, 14));
    expect(started()).toEqual(["Check GitHub"]);
    await checkAt(at(8, 15));
    expect(started()).toEqual([]);
  });

  it.each(["working", "blocked"])("waits while its last run is %s", async (state) => {
    rex.tabs = { "Check GitHub": state };
    await checkAt(at(4, 9));
    expect(started()).toEqual([]);
    rex.tabs = { "Check GitHub": "done" };
    await checkAt(at(4, 10));
    expect(started()).toEqual(["Check GitHub"]);
  });

  it("doesn't start again when the list is reopened while it's starting", async () => {
    rex.starting = Promise.withResolvers();
    void checkAt(at(4, 9));
    await rex.starting.promise;
    screen.renderer.destroy();
    delete rex.starting;
    calls = [];
    await open();
    expect(started()).toEqual([]);
  });

  it("that can't start says why, and waits for its next time", async () => {
    rex.error = "no such folder";
    await checkAt(at(4, 9));
    expect(await frame()).toContain("Check GitHub didn't start. Rex: no such folder");
    rex.error = "";
    await checkAt(at(4, 10));
    expect(started()).toEqual([]);
    expect(await frame()).toContain("didn't start"); // until a bot starts
    await checkAt(at(7, 9));
    expect(started()).toEqual(["Check GitHub"]);
    expect(await frame()).not.toContain("didn't start");
  });
});

describe("the list", () => {
  it("shows when each bot runs", async () => {
    expect(await frame()).toContain("Weekdays at 09:00");
    expect(await frame()).toContain("Next: Fri Dec 04 09:00");
    expect(await frame()).toContain("Last: never");
    await checkAt(at(4, 9));
    expect(await frame()).toContain("Next: Mon Dec 07 09:00");
    expect(await frame()).toContain("Last: Fri Dec 04 09:00");
  });

  it("picks up new and changed bots, and says what's wrong with a file", async () => {
    writeBot("inbox.md", bot("Inbox", "30 8 * * *"));
    writeBot("github.md", bot("Check GitHub", "weekdays"));
    await checkAt(at(4, 8, 10));
    expect(await frame()).toContain("Every day at 08:30");
    expect(await frame()).toMatch(/github\.md[\s\S]*"schedule" can't be read/);
    await checkAt(at(4, 8, 30));
    expect(started()).toEqual(["Inbox"]);
  });

  it("offers Check GitHub when there are no bots, and it waits for its next time", async () => {
    rmSync(inHome(".config/rex-bots"), { recursive: true });
    await checkAt(at(4, 10));
    expect(await frame()).toContain("No bots yet.");
    await click("Add ");
    expect(await frame()).toContain("Next: Fri Dec 04 13:00");
    expect(await frame()).not.toContain("No bots yet.");
    expect(started()).toEqual([]);
  });
});

describe("making bots", () => {
  const asked = () => calls.find(([, noun, verb]) => noun === "window" && verb === "new");

  it("opens Claude with the skill, in the folder the bots are in", async () => {
    rmSync(inHome(".config/rex-bots"), { recursive: true });
    await click("New bot");
    expect(asked()?.slice(3, 6)).toEqual(["New bot", "--cwd", inHome(".config/rex-bots")]);
    expect(asked()?.at(-1)).toBe("Use the rex-bots skill to help me create a bot.");
    expect(existsSync(inHome(".config/rex-bots"))).toBe(true);
  });

  it("edits a bot the same way, even when its file has a mistake", async () => {
    writeBot("github.md", "Check my PRs.");
    await checkAt(at(4, 8));
    await click("Edit");
    expect(asked()?.at(-1)).toBe("Use the rex-bots skill to help me edit the bot in github.md.");
  });

  it("says why Claude can't open", async () => {
    rex.error = "no session";
    await click("New bot");
    expect(await frame()).toContain("Rex: no session");
  });
});

describe("adding the list to Rex", () => {
  const SKILLS = [".claude/skills/rex-bots/SKILL.md", ".agents/skills/rex-bots/SKILL.md"];
  async function reopen() {
    screen.renderer.destroy();
    await open({ addable: true });
  }

  it("comes before making bots, and teaches your agents about them", async () => {
    await reopen();
    expect(await frame()).not.toContain("New bot");
    expect(SKILLS.map((path) => existsSync(inHome(path)))).toEqual([false, false]);
    await click("Add to Rex");
    expect(await frame()).toContain("New bot");
    expect(read("rex/init.lua")).toBe(`require("rex-bots")\n`);
    expect(read("rex/rex-bots.lua")).toContain("resume.trust.rex-bots");
    for (const path of SKILLS) expect(read(path)).toStartWith("---\nname: rex-bots\n");
  });

  it("offers Check GitHub once it's added, not before", async () => {
    rmSync(inHome(".config/rex-bots"), { recursive: true });
    await reopen();
    await checkAt(at(4, 10));
    expect(await frame()).toContain("Add to Rex");
    expect(await frame()).not.toContain("Check GitHub");
    await click("Add to Rex");
    expect(await frame()).toContain("Check GitHub");
  });

  it("is offered once, and later starts bring the skill up to date", async () => {
    await reopen();
    await click("Add to Rex");
    for (const path of SKILLS) writeFileSync(inHome(path), "An older skill");
    await reopen();
    expect(await frame()).not.toContain("Add to Rex");
    for (const path of SKILLS) expect(read(path)).toContain("# Rex bots");
  });

  it("changes nothing when Rex can't load it", async () => {
    await reopen();
    rex.error = "init.lua:1: no such module";
    await click("Add to Rex");
    expect(await frame()).toContain("no such module");
    expect(await frame()).toContain("Add to Rex");
    expect(SKILLS.map((path) => existsSync(inHome(path)))).toEqual([false, false]);
  });
});
