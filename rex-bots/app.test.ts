// Runs the whole list, and the background program, with a pretend rex and clock.

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestRenderer } from "@opentui/core/testing";
import type { Run } from "../shared/program.ts";
import { RUNNING, startInBackground } from "./background.ts";
import { start } from "./start.tsx";

// December 2026: the 4th is a Friday.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);

let now: Date;
let home: string;
// stopped: Rex's server isn't running. session: the Bots session is there. tabs: the tabs in it,
// with what each shows.
let rex: {
  apps: number;
  stopped?: boolean;
  session: boolean;
  tabs: Record<string, string>;
  background?: boolean; // the background program is running
  old?: boolean; // Rex is from before it could start Claude this way
  error?: string;
  starting?: PromiseWithResolvers<void>;
};
let calls: (readonly string[])[];
let check: () => unknown;
let screen: Awaited<ReturnType<typeof createTestRenderer>>;

const botsId = () => "session:bots";

const run: Run = async (argv) => {
  calls.push(argv);
  const command = argv.join(" ");
  const ok = (value: unknown) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
  if (command === "rex --autostart=false client ls --json") {
    if (rex.stopped) return { code: 4, stdout: "", stderr: "no Rex server is running" };
    const app = { info: { kind: "app" }, connection_state: "connected" };
    const cli = { info: { kind: "cli" }, connection_state: "connected" };
    return ok({ clients: [cli, ...Array(rex.apps).fill(app)] });
  }
  if (command === "rex ls --json") {
    const work = { session_id: "session:work", label: "work" };
    return ok({
      sessions: rex.session ? [work, { session_id: botsId(), label: "Bots" }] : [work],
    });
  }
  if (command === `rex window ls -s ${botsId()} --json`) {
    const windows = Object.keys(rex.tabs).map((label) => ({
      window_id: `window:${label}`,
      label,
      layers: [{ blocks: [{ block_id: label }] }],
    }));
    return ok({ windows });
  }
  if (command.endsWith("program_status")) {
    // In a Rex terminal, rex looks for a block only in the terminal's own session unless told.
    if (!command.includes(`-s ${botsId()}`))
      return { code: 3, stdout: "", stderr: `Error: block target "${argv.at(-2)}" not found` };
    const state = rex.tabs[argv.at(-2) ?? ""];
    return ok({ records: [{ state, app: "claude-code", effective_app: "claude-code" }] });
  }
  if (command === "rex config check --json") return ok({ path: inHome("rex/init.lua") });
  // An old Rex doesn't know the flag that gives Claude its PATH.
  if (rex.old && command === "rex version")
    return { code: 0, stdout: "rex 0.1.0-preview.25\ncommit: abc\n", stderr: "" };
  if (rex.old && argv.includes("--env"))
    return { code: 2, stdout: "", stderr: "Error: unknown flag: --env\n\nUsage:\n" };
  if (argv[0] === "pgrep") {
    const running = rex.background ? ["rex-bots background"] : [];
    const found = running.some((commandLine) => new RegExp(argv.at(-1) ?? "").test(commandLine));
    return { code: found ? 0 : 1, stdout: "", stderr: "" };
  }
  if (rex.starting) {
    rex.starting.resolve();
    return new Promise(() => {}); // never finishes
  }
  if (rex.error) return { code: 1, stdout: "", stderr: rex.error };
  if (command.startsWith("rex new Bots ")) {
    rex.session = true;
  }
  return ok({});
};

const inHome = (path: string) => join(home, path);
const read = (path: string) => readFileSync(inHome(path), "utf8");
const writeBot = (file: string, text: string) =>
  writeFileSync(inHome(`.config/rex-bots/${file}`), text);
const bot = (name: string, schedule = "0 9 * * 1-5") =>
  `---\nname: ${name}\nschedule: "${schedule}"\nfolder: ~/work\n---\nCheck my PRs.\n`;

async function open({ addable = false, width = 100 } = {}) {
  screen = await createTestRenderer({ width, height: 30 });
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
    path: '/opt/it"s/bin:/usr/bin',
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
async function press(key: Parameters<typeof screen.mockInput.pressKey>[0]) {
  await frame();
  screen.mockInput.pressKey(key);
  await Bun.sleep(5); // lets the pretend rex's answers arrive
}
// What the list does when this time comes.
async function checkAt(time: Date) {
  now = time;
  calls = [];
  await check();
}
// The bots whose tabs were opened in the Bots session.
const started = () =>
  calls
    .filter(([, noun, verb, , , , , to, session]) => {
      return noun === "window" && verb === "new" && to === "-s" && session === "session:bots";
    })
    .map(([, , , name]) => name);

// The program with no list, and what it does when each time comes.
async function background() {
  let act: () => unknown = () => {};
  let ticking = true;
  const every = (tick: () => unknown) => {
    act = tick;
    return () => {
      ticking = false;
    };
  };
  const computer = { run, home, claude: "/bin/claude", now: () => now };
  const ended = startInBackground(computer, every);
  await Bun.sleep(5); // its first check
  async function tickAt(time: Date) {
    now = time;
    calls = [];
    await act();
  }
  return { tickAt, ended, ticking: () => ticking };
}

beforeEach(async () => {
  home = mkdtempSync(join(tmpdir(), "rex-bots-"));
  mkdirSync(join(home, ".config/rex-bots"), { recursive: true });
  [now, rex, calls] = [at(4, 8), { apps: 1, session: true, tabs: {} }, []];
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
    expect(call?.slice(6, 9)).toEqual(["--focus=false", "-s", "session:bots"]);
    expect(call?.slice(-5, -2)).toEqual([
      "/bin/claude",
      "--append-system-prompt",
      expect.stringContaining("rex-bots skill"),
    ]);
    expect(call?.slice(-2)).toEqual(["--", "Check my PRs."]);
  });

  it("makes the Bots session with its tab when there isn't one", async () => {
    rex.session = false;
    writeBot("inbox.md", bot("Inbox", "30 9 * * *"));
    await checkAt(at(4, 8, 30));
    await checkAt(at(4, 9));
    const made = calls.find(([, verb]) => verb === "new");
    expect(made?.slice(2, 7)).toEqual([
      "Bots",
      "--window",
      "Check GitHub",
      "--cwd",
      `${home}/work`,
    ]);
    expect(made?.slice(-2)).toEqual(["--", "Check my PRs."]);
    expect(started()).toEqual([]);
    await checkAt(at(4, 9, 30));
    expect(started()).toEqual(["Inbox"]);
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

describe("Run now", () => {
  it("starts a bot whatever its schedule, and it still runs at its next time", async () => {
    await click("Run now");
    expect(started()).toEqual(["Check GitHub"]);
    expect(await frame()).toContain("Last: Fri Dec 04 08:00");
    expect(await frame()).toContain("Next: Fri Dec 04 09:00");
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
  });

  it("waits like the schedule does while the bot's last run hasn't finished, and says so", async () => {
    rex.tabs = { "Check GitHub": "working" };
    await click("Run now");
    expect(started()).toEqual([]);
    expect(await frame()).toContain("Check GitHub's last run is still working or waiting for you.");
  });

  it("says why when the bot can't start", async () => {
    rex.error = "no such folder";
    await click("Run now");
    expect(await frame()).toContain("Check GitHub didn't start. Rex: no such folder");
  });

  it("isn't offered for a file with a mistake", async () => {
    writeBot("github.md", "Check my PRs.");
    await checkAt(at(4, 8));
    expect(await frame()).toContain("Edit");
    expect(await frame()).not.toContain("Run now");
  });
});

describe("a Rex that's too old to start Claude", () => {
  beforeEach(() => {
    rex.old = true;
  });

  it("is named as soon as the list opens, with what to do", async () => {
    screen.renderer.destroy();
    await open();
    expect(await frame()).toContain("This needs a newer Rex than 0.1.0-preview.25.");
    expect(await frame()).toContain("Update Rex");
  });

  it("is the reason a bot gives for not starting", async () => {
    await click("Run now");
    expect(await frame()).toContain("needs a newer Rex than 0.1.0-preview.25");
    expect(await frame()).not.toContain("unknown flag");
  });
});

describe("with the list closed", () => {
  beforeEach(() => screen.renderer.destroy());

  it("a bot still starts when it's due", async () => {
    const program = await background();
    await program.tickAt(at(4, 8, 59));
    expect(started()).toEqual([]);
    await program.tickAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
    expect(program.ticking()).toBe(true);
  });

  it("the program ends when Rex's server stops, and doesn't start it again", async () => {
    const program = await background();
    rex.stopped = true;
    await program.tickAt(at(4, 9));
    expect(calls).toEqual([["rex", "--autostart=false", "client", "ls", "--json"]]);
    await program.ended;
    expect(program.ticking()).toBe(false);
  });

  it.each([
    ["rex-bots background", true],
    ["/opt/homebrew/bin/rex-bots background", true],
    ["/bin/zsh -c pgrep -fl 'rex-bots background'", false],
    ["tail -f rex-bots background.log", false],
    ["/bin/sh -c pgrep -f x >/dev/null || exec rex-bots background", false],
    ["rex-bots", false],
  ])("only the program itself counts as already running: %s", (commandLine, running) => {
    expect(new RegExp(RUNNING).test(commandLine)).toBe(running);
  });

  it("a bot that can't start says why when the list is next open", async () => {
    const program = await background();
    rex.error = "no such folder";
    await program.tickAt(at(4, 9));
    rex.error = "";
    await open();
    expect(await frame()).toContain("Check GitHub didn't start. Rex: no such folder");
  });
});

describe("the list", () => {
  it("says bots need it open until it's added to Rex", async () => {
    expect(await frame()).toContain("Bots start while this list and the Rex app are open.");
    screen.renderer.destroy();
    await open({ addable: true });
    await click("Add to Rex");
    expect(await frame()).toContain("Bots start while the Rex app is open.");
  });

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

  it("isn't needed for your agents to learn about bots", async () => {
    await reopen();
    for (const path of SKILLS) expect(read(path)).toStartWith("---\nname: rex-bots\n");
    expect(existsSync(inHome("rex/init.lua"))).toBe(false);
  });

  it.each([
    ["click", () => click("Add to Rex")],
    ["key", () => press("y")],
  ])("puts the list in Rex's config, where Rex starts bots without it: %s", async (_how, add) => {
    await reopen();
    await add();
    expect(await frame()).not.toContain("Add to Rex");
    expect(read("rex/init.lua")).toBe(`require("rex-bots")\n`);
    expect(read("rex/rex-bots.lua")).toContain("resume.trust.rex-bots");
    expect(read("rex/rex-bots.lua")).toContain("exec rex-bots background");
    expect(read("rex/rex-bots.lua")).toContain(
      String.raw`env = { PATH = "/opt/it\"s/bin:/usr/bin" }`,
    );
  });

  it.each([
    ["click", () => click("Not now")],
    ["key", () => press("n")],
  ])("can wait, and the list works until you're asked again: %s", async (_how, decline) => {
    await reopen();
    expect(await frame()).toContain("New bot");
    await decline();
    expect(await frame()).not.toContain("Add to Rex");
    await press("y"); // only answers the question while it's asked
    expect(existsSync(inHome("rex/init.lua"))).toBe(false);
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
    await reopen();
    expect(await frame()).toContain("Add to Rex");
  });

  it("doesn't come before your first bot", async () => {
    rmSync(inHome(".config/rex-bots"), { recursive: true });
    await reopen();
    await checkAt(at(4, 10));
    expect(await frame()).toContain("Add to Rex");
    await click("  Add  ");
    expect(await frame()).toContain("Next: Fri Dec 04 13:00");
  });

  it("is offered once, and later starts bring the skill up to date", async () => {
    await reopen();
    await click("Add to Rex");
    for (const path of SKILLS) writeFileSync(inHome(path), "An older skill");
    await reopen();
    expect(await frame()).not.toContain("Add to Rex");
    for (const path of SKILLS) expect(read(path)).toContain("# Rex bots");
  });

  it("says so when Rex isn't starting bots on its own, until it is", async () => {
    await reopen();
    await click("Add to Rex");
    await checkAt(at(4, 8, 1));
    expect(await frame()).toContain("Bots start while this list and the Rex app are open.");
    expect(await frame()).toContain("run: rex config reload");
    rex.background = true;
    await checkAt(at(4, 8, 2));
    expect(await frame()).toContain("Bots start while the Rex app is open.");
    expect(await frame()).not.toContain("rex config reload");
  });

  it("changes nothing when Rex can't load it", async () => {
    await reopen();
    rex.error = "init.lua:1: no such module";
    await click("Add to Rex");
    expect(await frame()).toContain("no such module");
    expect(await frame()).toContain("Add to Rex");
    expect(existsSync(inHome("rex/init.lua"))).toBe(false);
  });
});
