// Runs the whole list, and the background program, with a pretend rex and clock.

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { CliRenderEvents, rgbToHex, type TerminalColors } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { type Run, runProgram, TIMED_OUT } from "../shared/program.ts";
import { COLOR } from "../shared/screen/parts.tsx";
import { FRAMES, ICON } from "../shared/screen/signals/SignalIcon.tsx";
import { SHADE } from "../shared/screen/stripe.ts";
import { type Theme, themeFrom } from "../shared/screen/theme.ts";
import { RUNNING, startInBackground } from "./background.ts";
import { carryOut, readCommand } from "./commands.ts";
import { recordProgram } from "./files.ts";
import { rexBotsAddon } from "./rex/config.ts";
import type { Report } from "./rex/status.ts";
import { colorFor } from "./screen/colors.ts";
import { start } from "./start.tsx";
import type { Follow } from "./watch.ts";

// December 2026: the 4th is a Friday.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);

type ProgramStatus = Parameters<Report>[0];

let now: Date;
let home: string;
// What a tab shows Rex: what Claude says in it, nothing when no program in it reports, such as
// a shell, or what a program other than Claude reports, such as the list.
type Shown = string | null | Readonly<{ app: string; state: string }>;
type Tabs = Record<string, Shown | readonly Shown[]>;
// stopped: Rex's server isn't running. session: the Bots session is there. tabs: the tabs in it,
// with what each shows, and a list for a name that has several tabs.
let rex: {
  apps: number;
  stopped?: boolean;
  session: boolean;
  id?: string; // the Bots session's ID, when it was made again
  tabs: Tabs;
  closed: string[]; // the IDs of the Bots session's tabs that were closed
  opens?: string; // what Claude says as soon as its new tab opens, which is nothing at first
  whileOpening?: Tabs; // the tabs once you've answered Claude in some while a new tab opens
  cantList?: boolean; // Rex fails to list the Bots session's tabs
  cantClose?: string; // the ID of a tab Rex can't find to close, as when you just closed it
  active?: string; // the ID of the Bots session's active tab, which tests leave out unless needed
  background?: boolean; // the background program is running
  processes?: string[]; // the command lines of the other programs running
  others?: string[]; // the command lines of other people's programs
  installedIn?: string; // rex-bots's folder, so Rex can start it from a PATH that has it
  cantLoad?: string; // why Rex can't load a config file it's asked to check
  noConfig?: boolean; // Rex doesn't say where its config is
  noConfigFor?: number; // how many more times it doesn't, as when it fails for a moment
  configAsked?: () => void; // what you do as Rex is asked where its config is, such as edit it
  ignoresKill?: boolean; // the background program keeps running when it's told to stop
  startsLate?: boolean; // Rex starts the background program a moment after it reloads
  // The background program Rex starts records its PID only once this resolves, as one that has
  // only just started.
  recording?: Promise<void>;
  reloadsLeft?: number; // how many more times Rex reloads its config before it can't
  // Why Rex then can't: an error it found in its config, which it prints as a line of its report,
  // such as `error init.lua:4: ...`, while its stderr says only that there were errors.
  reloadError?: string;
  old?: boolean; // Rex is from before it could start Claude this way
  server?: string; // the running server's version, when it isn't the one rex itself is from
  error?: string;
  starting?: PromiseWithResolvers<void>;
  slowToMake?: boolean; // Rex takes a while to make a session
  finding?: Promise<void>; // what looking for programs waits for
  opening?: PromiseWithResolvers<void>; // what opening a tab or session waits for
  // Rex doesn't answer when it's asked to open a tab, until the test says a call's time is up.
  // Then a call that was given a time limit gives up, and one that wasn't waits on.
  stuck?: PromiseWithResolvers<void>;
  hangs?: string; // the start of the rex command that's stuck, when it isn't opening a tab
  // The start of a command that can't be started, as when the computer can't start another
  // program for a moment.
  cantStart?: string;
};
// The background programs Rex started, by PID, with the first line of the rex-bots.lua each was
// started from.
let programs: Map<string, string>;
let nextPid: number;
let calls: (readonly string[])[];
let check: () => unknown;
let screen: Awaited<ReturnType<typeof createTestRenderer>>;
let statuses: ProgramStatus[]; // what the list told Rex about its own tab
// Who follows Rex's events: the server's, or a session's, by its ID.
let followers: Map<string, (line: string) => void>;
let enders: Map<string, () => void>; // what each follower calls when its rex ends by itself

const botsId = () => rex.id ?? "session:bots";

// How many of the pretend rex's answers are still to come.
let pending = 0;

// Waits until the pretend rex has answered all it was asked, and what its answers led to has run.
async function settle() {
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setImmediate(resolve)); // once the promises waiting have run
    if (pending === 0) return;
  }
  throw new Error("The pretend rex is still answering.");
}

const run: Run = async (argv, options) => {
  pending++;
  try {
    return await answer(argv, options);
  } finally {
    pending--;
  }
};

async function answer(argv: readonly string[], options: Parameters<Run>[1]) {
  calls.push(argv);
  const command = argv.join(" ");
  const ok = (value: unknown) => ({ code: 0, stdout: JSON.stringify(value), stderr: "" });
  if (rex.cantStart && command.startsWith(rex.cantStart))
    throw Object.assign(new Error("spawn EAGAIN"), { code: "EAGAIN" });
  if (rex.stuck && (rex.hangs ? command.startsWith(rex.hangs) : argv.includes("new"))) {
    pending--; // nothing to wait for until the test says
    await rex.stuck.promise;
    if (options?.timeoutMs === undefined) return new Promise<never>(() => {});
    pending++;
    return { code: TIMED_OUT, stdout: "", stderr: "" };
  }
  if (command === "rex --autostart=false client ls --json") {
    if (rex.stopped) return { code: 4, stdout: "", stderr: "no Rex server is running" };
    const app = { info: { kind: "app" }, connection_state: "connected" };
    const cli = { info: { kind: "cli" }, connection_state: "connected" };
    return ok({ clients: [cli, ...Array(rex.apps).fill(app)] });
  }
  // Asked without --autostart=false, rex starts its server when it isn't running.
  if (command === "rex --autostart=false ls --json" && rex.stopped)
    return { code: 4, stdout: "", stderr: "no Rex server is running" };
  if (command === "rex ls --json" || command === "rex --autostart=false ls --json") {
    const work = { session_id: "session:work", label: "work" };
    return ok({
      sessions: rex.session ? [work, { session_id: botsId(), label: "Bots" }] : [work],
    });
  }
  if (command === `rex window ls -s ${botsId()} --json` && rex.cantList)
    return { code: 1, stdout: "", stderr: "Error: request failed" };
  if (command === `rex window ls -s ${botsId()} --json`) {
    const windows = Object.entries(rex.tabs).flatMap(([label, states]) =>
      [states].flat().map((_, at) => ({
        window_id: `window:${label}:${at}`,
        label,
        layers: [{ blocks: [{ block_id: `${label}:${at}` }] }],
      })),
    );
    const open = windows.filter(({ window_id }) => !rex.closed.includes(window_id));
    return ok({ ...(rex.active ? { active_window_id: rex.active } : {}), windows: open });
  }
  if (command.endsWith("program_status")) {
    // In a Rex terminal, rex looks for a block only in the terminal's own session unless told.
    if (!command.includes(`-s ${botsId()}`))
      return { code: 3, stdout: "", stderr: `Error: block target "${argv.at(-2)}" not found` };
    const block = argv.at(-2) ?? "";
    const label = block.slice(0, block.lastIndexOf(":"));
    const shown = [rex.tabs[label]].flat()[Number(block.slice(block.lastIndexOf(":") + 1))];
    if (shown === null) return ok({ records: [] });
    const { app, state } = typeof shown === "object" ? shown : { app: "claude-code", state: shown };
    return ok({ records: [{ state, app, effective_app: app }] });
  }
  if (command === "rex config check --json") {
    rex.configAsked?.();
    if (rex.noConfigFor) rex.noConfigFor--;
    else if (!rex.noConfig) return ok({ path: inHome("rex/init.lua") });
    return { code: 1, stdout: "", stderr: "Error: no config" };
  }
  if (command.startsWith("rex config check ") && rex.cantLoad) {
    const report = { diagnostics: [{ severity: "error", message: rex.cantLoad }] };
    return {
      code: 1,
      stdout: JSON.stringify(report),
      stderr: "Error: the configuration has errors",
    };
  }
  if (command === "rex --autostart=false server status --json") {
    const version = rex.server ?? (rex.old ? "0.1.0-preview.25" : "1.0.2-preview.1");
    return { code: 0, stdout: JSON.stringify({ rex_version: version }), stderr: "" };
  }
  // An old Rex doesn't know the flag that gives Claude its PATH.
  if (rex.old && command === "rex version")
    return { code: 0, stdout: "rex 0.1.0-preview.25\ncommit: abc\n", stderr: "" };
  if (rex.old && argv.includes("--env"))
    return { code: 2, stdout: "", stderr: "Error: unknown flag: --env\n\nUsage:\n" };
  if (argv[0] === "pgrep" && rex.finding) {
    pending--; // nothing to wait for until the test says
    await rex.finding;
    pending++;
  }
  if (argv[0] === "pgrep") {
    const found = running(argv).filter(({ line }) => new RegExp(argv.at(-1) ?? "").test(line));
    const pids = found.map(({ pid }) => `${pid}\n`).join("");
    return { code: found.length ? 0 : 1, stdout: pids, stderr: "" };
  }
  if (argv[0] === "kill") return stop(argv.at(-1) ?? "");
  if (rex.starting) {
    rex.starting.resolve();
    pending--; // nothing waits for it
    return new Promise<never>(() => {}); // never finishes
  }
  if (rex.opening && argv.includes("new")) {
    pending--; // nothing to wait for until the test says
    await rex.opening.promise;
    pending++;
  }
  if (rex.error) return { code: 1, stdout: "", stderr: rex.error };
  if (command.startsWith("rex new Bots ")) {
    if (rex.slowToMake) await Bun.sleep(20);
    [rex.session, rex.tabs, rex.closed] = [true, { [argv[4] ?? ""]: [rex.opens ?? null] }, []];
    const window_id = `window:${argv[4] ?? ""}:0`;
    const made = {
      session_id: botsId(),
      initial_windows: [{ window_id, block_ids: [], revision: 1 }],
    };
    if (argv.includes("--json")) return ok(made);
  }
  if (command.startsWith("rex window new ") && command.includes(` -s ${botsId()} `)) {
    return openTab(argv[3] ?? "", argv.includes("--json"));
  }
  if (command.startsWith("rex window close ")) return closeTabs(argv.slice(3));
  if (argv[1] === "send") return sendTo(argv.slice(2));
  if (command === "rex config reload") {
    if (rex.reloadsLeft === 0 && rex.reloadError !== undefined)
      return {
        code: 1,
        stdout: `${rex.reloadError}\n`,
        stderr: "Error: the configuration has errors",
      };
    if (rex.reloadsLeft === 0) return { code: 1, stdout: "", stderr: "Error: lost the server" };
    if (rex.reloadsLeft !== undefined) rex.reloadsLeft--;
    reloadConfig();
  }
  return ok({});
}

// The programs running, by PID, and each one's command line. pgrep counts other people's only
// when it isn't told whose to look for.
function running(argv: readonly string[]) {
  const mine = argv[argv.indexOf("-U") + 1] === String(userInfo().uid);
  const others = mine
    ? []
    : (rex.others ?? []).map((line, at) => ({ pid: String(800 + at), line }));
  return [
    ...(rex.background ? [{ pid: "40", line: "rex-bots background" }] : []),
    ...[...programs.keys()].map((pid) => ({ pid, line: "rex-bots background" })),
    ...(rex.processes ?? []).map((line, at) => ({ pid: String(900 + at), line })),
    ...others,
  ];
}

function stop(pid: string) {
  if (rex.ignoresKill) return { code: 0, stdout: "", stderr: "" };
  if (pid === "40") rex.background = false;
  else if (!programs.delete(pid))
    return { code: 1, stdout: "", stderr: `kill: ${pid}: No such process` };
  return { code: 0, stdout: "", stderr: "" };
}

// Rex runs rex-bots.lua when init.lua loads it. Unless the program that starts bots is running,
// the file starts it with the PATH saved there, which works only when rex-bots is on that PATH.
// The program records its PID as it starts.
function reloadConfig() {
  const [init, addon] = [inHome("rex/init.lua"), inHome("rex/rex-bots.lua")];
  if (!existsSync(init) || !existsSync(addon)) return;
  if (!readFileSync(init, "utf8").includes('require("rex-bots")')) return;
  const lua = readFileSync(addon, "utf8");
  const saved: string = JSON.parse(lua.match(/PATH = ("(?:[^"\\]|\\.)*")/)?.[1] ?? '""');
  if (!lua.includes("exec rex-bots background") || !rex.installedIn) return;
  if (!saved.split(":").includes(rex.installedIn)) return;
  const uid = String(userInfo().uid);
  if (running(["-U", uid]).some(({ line }) => new RegExp(RUNNING).test(line))) return;
  const startIt = () => {
    const pid = String(nextPid++);
    programs.set(pid, lua.split("\n")[0] ?? "");
    const record = () => recordProgram(home, pid); // as the program does when it starts
    if (rex.recording) void rex.recording.then(record);
    else record();
  };
  if (rex.startsLate)
    setImmediate(startIt); // once what's waiting for the reload has gone on
  else startIt();
}

// A new tab in the Bots session. Rex prints its ID, or with --json, what it made.
function openTab(label: string, json: boolean) {
  rex.tabs = rex.whileOpening ?? rex.tabs;
  delete rex.whileOpening;
  const tabs = rex.tabs[label] === undefined ? [] : [rex.tabs[label]].flat();
  rex.tabs = { ...rex.tabs, [label]: [...tabs, rex.opens ?? null] };
  const [window_id, block_id] = [`window:${label}:${tabs.length}`, `${label}:${tabs.length}`];
  const made = { window_id, block_ids: [block_id], revision: 2 };
  return { code: 0, stdout: json ? JSON.stringify(made) : `${window_id}\n`, stderr: "" };
}

// In a Rex terminal, rex finds a tab of another session only when told which. Rex closes none of
// the tabs when it can't find one of them.
function closeTabs(args: readonly string[]) {
  const scope = args.indexOf("-s");
  const session = scope === -1 ? null : args[scope + 1];
  const windows = scope === -1 ? args : args.filter((_, at) => at !== scope && at !== scope + 1);
  const missing = windows.find((id) => session !== botsId() || id === rex.cantClose);
  if (missing)
    return { code: 3, stdout: "", stderr: `Error: window target "${missing}" not found` };
  rex.closed.push(...windows);
  return { code: 0, stdout: "", stderr: "" };
}

// What was sent to a terminal in the Bots session and submitted, as `rex send -s SESSION -b
// BLOCK --submit TEXT`, by block. In a Rex terminal, rex finds another session's block only when
// told which.
let sent: { block: string; text: string }[] = [];
function sendTo(args: readonly string[]) {
  const [scope, session, b, block, submit, text] = args;
  const found = scope === "-s" && session === botsId() && b === "-b" && submit === "--submit";
  if (!found || !block || text === undefined)
    return { code: 3, stdout: "", stderr: `Error: block target "${block}" not found` };
  sent.push({ block, text });
  return { code: 0, stdout: "", stderr: "" };
}

const inHome = (path: string) => join(home, path);
const read = (path: string) => readFileSync(inHome(path), "utf8");
const writeBot = (file: string, text: string) =>
  writeFileSync(inHome(`.config/rex-bots/${file}`), text);
const bot = (name: string, schedule = "0 9 * * 1-5") =>
  `---\nname: ${name}\nschedule: "${schedule}"\nfolder: ~/work\n---\nCheck my PRs.\n`;

// The bot in this file opened the tabs named label in the Bots session, as if its runs had
// recorded them. Only those are the bot's to read and close.
// count: how many, when not those the Bots session has now.
function ownTabs(
  file: string,
  label: string,
  count = rex.tabs[label] === undefined ? 0 : [rex.tabs[label]].flat().length,
) {
  const path = inHome(".local/state/rex-bots/runs.json");
  const runs = JSON.parse(readFileSync(path, "utf8"));
  const tabs = Array.from({ length: count }, (_, at) => `window:${label}:${at}`);
  writeFileSync(path, JSON.stringify({ ...runs, [file]: { ...runs[file], tabs } }));
}

// session: the session whose events to follow, or null for the server's own.
const follow =
  (session: string | null): Follow =>
  (onLine, ended) => {
    const followed = session ?? "server";
    followers.set(followed, onLine);
    enders.set(followed, ended);
    return () => {
      if (followers.get(followed) === onLine) followers.delete(followed);
    };
  };

// The rex that follows these events ends by itself, as when it crashes. followed: the session's
// ID, or "server".
async function eventsEnd(followed: string) {
  const ended = enders.get(followed);
  followers.delete(followed);
  ended?.();
  await settle();
}

// path: the PATH of the terminal the list was opened from. Resolves with what the list's program
// waits for before it ends.
// sleep: what waiting for the old background program to stop waits for, which is nothing unless
// the test says.
async function open({
  addable = false,
  width = 100,
  path = '/opt/it"s/bin:/usr/bin',
  sleep = (_ms: number): Promise<unknown> => Promise.resolve(),
} = {}) {
  screen = await createTestRenderer({ width, height: 30 });
  const every = (act: () => unknown) => {
    check = act;
    return () => {};
  };
  const finished = await start({
    renderer: screen.renderer,
    run,
    home,
    which: (program) => installed(program),
    now: () => now,
    every,
    addable,
    path,
    report: (status) => {
      statuses.push(status);
    },
    follow,
    sleep,
  });
  await settle(); // the list finds the Bots session
  return finished;
}

// Rex tells whoever follows the server that a session was made, renamed or closed.
async function sessionEvent(event: object) {
  followers.get("server")?.(JSON.stringify(event));
  await settle();
}

// Claude in each of these tabs of the Bots session reports what it's doing.
async function claudeSays(tabs: typeof rex.tabs) {
  rex.tabs = tabs;
  for (const [label, states] of Object.entries(tabs)) {
    for (const [at, state] of [states].flat().entries()) {
      const record = { state, app: "claude-code", effective_app: "claude-code" };
      const reported = { id: "", record, reason: "report" };
      const block = {
        block_id: `${label}:${at}`,
        name: "program_status_changed",
        payload: reported,
      };
      const event = { type: "block_event", payload: block };
      followers.get(botsId())?.(
        JSON.stringify({ type: "session_event", payload: { session_id: botsId(), event } }),
      );
    }
  }
  await settle();
}
const frame = async () => {
  await screen.flush();
  return screen.captureCharFrame();
};
async function click(text: string) {
  const lines = (await frame()).split("\n");
  const y = lines.findIndex((line) => line.includes(text));
  await screen.mockMouse.click(lines[y]?.indexOf(text) ?? -1, y);
  await settle();
}
async function press(key: Parameters<typeof screen.mockInput.pressKey>[0]) {
  await frame();
  screen.mockInput.pressKey(key);
  await settle();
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

// Every program is in /bin.
const onPath = (program: string) => `/bin/${program}`;
// Where the list finds each program: in /bin, unless a test says otherwise.
let installed: (program: string) => string | null = onPath;
// Every program is in /bin, but claude is where it says, or nowhere.
const claudeAt = (claude: string | null) => (program: string) =>
  program === "claude" ? claude : onPath(program);

// The program with no list, and what it does when each time comes. claude: where it finds Claude.
// told: resolves when the program is told to stop, as an upgrade does.
async function background({
  claude = "/bin/claude" as string | null,
  told = new Promise<void>(() => {}),
} = {}) {
  let act: () => unknown = () => {};
  let ticking = true;
  const every = (tick: () => unknown) => {
    act = tick;
    return () => {
      ticking = false;
    };
  };
  const computer = { run, home, which: claudeAt(claude), now: () => now };
  const ended = startInBackground(computer, every, told);
  await settle(); // its first check
  async function tickAt(time: Date) {
    now = time;
    calls = [];
    await act();
  }
  return { tickAt, tick: () => act(), ended, ticking: () => ticking };
}

// Another rex-bots program, as a process of its own, that runs this code, once the code has
// printed "starting".
async function anotherProgram(code: string) {
  const child = Bun.spawn([process.execPath, "-e", code], {
    env: { HOME: home, PATH: "/usr/bin:/bin" },
    stdout: "pipe",
  });
  for await (const piece of child.stdout) {
    if (new TextDecoder().decode(piece).includes("starting")) break;
  }
  return child;
}

// Another rex-bots program in the middle of starting a bot.
const anotherStarting = () =>
  anotherProgram(`import { oneStartAtATime } from ${JSON.stringify(join(import.meta.dir, "files.ts"))};
    await oneStartAtATime(process.env.HOME, 0, async () => {
      console.log("starting");
      await new Promise(() => {});
    });`);

beforeEach(async () => {
  installed = onPath;
  home = mkdtempSync(join(tmpdir(), "rex-bots-"));
  mkdirSync(join(home, ".config/rex-bots"), { recursive: true });
  mkdirSync(join(home, "work")); // the bots' folder
  [now, rex, calls, statuses, followers, enders, programs, nextPid] = [
    at(4, 8),
    { apps: 1, session: true, tabs: {}, closed: [] },
    [],
    [],
    new Map(),
    new Map(),
    new Map(),
    100,
  ];
  writeBot("github.md", bot("Check GitHub"));
  sent = [];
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

  it.each(["working", "blocked"])(
    "starts in a new tab while an earlier run is %s, and keeps that tab",
    async (state) => {
      rex.tabs = { "Check GitHub": state };
      ownTabs("github.md", "Check GitHub");
      await checkAt(at(4, 9));
      expect(started()).toEqual(["Check GitHub"]);
      expect(rex.closed).toEqual([]);
      const runs = JSON.parse(read(".local/state/rex-bots/runs.json"));
      expect(runs["github.md"].tabs).toEqual(["window:Check GitHub:0", "window:Check GitHub:1"]);
    },
  );

  it("finishes starting when the list closes in the middle, before the list's program ends", async () => {
    screen.renderer.destroy();
    const finished = await open();
    rex.opening = Promise.withResolvers();
    void checkAt(at(4, 9));
    await settle(); // Rex is opening the tab
    screen.renderer.destroy();
    let done = false;
    void finished().then(() => {
      done = true;
    });
    await settle();
    expect(done).toBe(false);
    rex.opening.resolve();
    await settle();
    expect(done).toBe(true);
    const runs = JSON.parse(read(".local/state/rex-bots/runs.json"));
    expect(runs["github.md"]).toMatchObject({ lastRun: at(4, 9).toISOString(), error: null });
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

  // As when Rex's server hangs. Rex may still open the tab, so whether the bot started isn't
  // known until the next start looks.
  it("gives up when Rex doesn't answer as it starts, says so, and starts it once Rex has no tab for it", async () => {
    writeBot("inbox.md", bot("Inbox", "30 9 * * *"));
    await checkAt(at(4, 8, 1)); // the list sees Inbox
    rex.stuck = Promise.withResolvers();
    void checkAt(at(4, 9));
    await settle(); // Rex is asked to open the tab
    rex.stuck.resolve(); // the time a rex call has is up
    await settle();
    expect(await frame()).toContain(
      "Rex didn't answer in time, so Check GitHub may not have started.",
    );
    expect(await frame()).not.toContain("didn't start");
    delete rex.stuck;
    await checkAt(at(4, 9, 30));
    expect(started()).toEqual(["Check GitHub"]);
    await checkAt(at(4, 9, 31));
    expect(started()).toEqual(["Inbox"]);
  });

  it("says it didn't start when Rex doesn't answer whether it's too old to start it", async () => {
    [rex.stuck, rex.hangs] = [Promise.withResolvers(), "rex --autostart=false server status"];
    void checkAt(at(4, 9));
    await settle(); // Rex is asked which version it is
    rex.stuck.resolve(); // the time a rex call has is up
    await settle();
    expect(calls.filter((argv) => argv.includes("new"))).toEqual([]);
    expect(await frame()).toContain("Rex didn't answer in time, so Check GitHub didn't start.");
  });

  it("runs a new bot at its first time, though Rex didn't answer as the list first saw it", async () => {
    writeBot("inbox.md", bot("Inbox", "30 9 * * *"));
    rex.stuck = Promise.withResolvers();
    void checkAt(at(4, 9)); // the list sees Inbox, and starts Check GitHub
    await settle(); // Rex is asked to open the tab
    rex.stuck.resolve(); // the time a rex call has is up
    await settle();
    delete rex.stuck;
    await checkAt(at(4, 9, 30));
    expect(started()).toEqual(["Check GitHub"]); // as Rex has no tab for it
    await checkAt(at(4, 9, 31));
    expect(started()).toEqual(["Inbox"]);
  });

  // As when Rex is slow for a moment: what it didn't say isn't known, so it isn't taken for none.
  it.each([
    ["which sessions there are", "rex --autostart=false ls"],
    ["which tabs the Bots session has", "rex window ls"],
    ["what Claude says in the bot's tab", "rex block call"],
  ])("doesn't start while Rex doesn't say %s, and says so", async (_what, command) => {
    rex.tabs = { "Check GitHub": "working" };
    ownTabs("github.md", "Check GitHub");
    [rex.stuck, rex.hangs] = [Promise.withResolvers(), command];
    void checkAt(at(4, 9));
    await settle(); // Rex is asked
    rex.stuck.resolve(); // the time a rex call has is up
    await settle();
    expect(calls.filter((argv) => argv.includes("new"))).toEqual([]);
    expect(await frame()).toContain("Rex didn't answer in time.");
  });

  it("doesn't start, or forget its tabs, while Rex fails to list them", async () => {
    rex.tabs = { "Check GitHub": "done" };
    ownTabs("github.md", "Check GitHub");
    rex.cantList = true;
    await checkAt(at(4, 9));
    expect(started()).toEqual([]);
    const runs = () => JSON.parse(read(".local/state/rex-bots/runs.json"))["github.md"];
    expect(runs().tabs).toEqual(["window:Check GitHub:0"]);
    rex.cantList = false;
    await checkAt(at(4, 9, 30));
    expect(started()).toEqual(["Check GitHub"]);
    expect(rex.closed).toEqual(["window:Check GitHub:0"]);
  });

  // Rex can still open the tab after rex has given up on it.
  it("doesn't start again when Rex opened its tab after rex gave up", async () => {
    rex.stuck = Promise.withResolvers();
    void checkAt(at(4, 9));
    await settle(); // Rex is asked to open the tab
    rex.stuck.resolve(); // the time a rex call has is up
    await settle();
    delete rex.stuck;
    rex.tabs = { "Check GitHub": "idle" }; // Rex opened it anyway, and Claude is starting
    calls = [];
    await click("Run now");
    expect(started()).toEqual([]);
    expect(await frame()).toContain("Check GitHub started less than a minute ago.");
    const runs = JSON.parse(read(".local/state/rex-bots/runs.json"));
    expect(runs["github.md"]).toMatchObject({ lastRun: at(4, 9).toISOString(), error: null });
    expect(runs["github.md"].tabs).toEqual(["window:Check GitHub:0"]); // found by its name
  });

  it("lets the list's program end when Rex doesn't answer as it starts", async () => {
    screen.renderer.destroy();
    const finished = await open();
    rex.stuck = Promise.withResolvers();
    void checkAt(at(4, 9));
    await settle(); // Rex is asked to open the tab
    screen.renderer.destroy();
    let done = false;
    void finished().then(() => {
      done = true;
    });
    rex.stuck.resolve(); // the time a rex call has is up
    await settle();
    expect(done).toBe(true);
  });

  it("that can't start from the list doesn't open another list", async () => {
    rex.error = "no such folder";
    await checkAt(at(4, 9));
    await click("Run now");
    expect(calls.filter((argv) => argv[0] === "rex" && argv.at(-1) === "rex-bots")).toEqual([]);
    expect(await frame()).toContain("Check GitHub didn't start. Rex: no such folder");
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

describe("closing the list", () => {
  it("happens with q, as with Ctrl-C", async () => {
    await press("q");
    expect(screen.renderer.isDestroyed).toBe(true);
  });

  it("doesn't happen with a q typed with Ctrl or Meta held", async () => {
    for (const modifier of [{ ctrl: true }, { meta: true }]) {
      screen.mockInput.pressKey("q", modifier);
      await settle();
    }
    expect(screen.renderer.isDestroyed).toBe(false);
  });
});

describe("keys", () => {
  const asked = () => calls.findLast(([, noun, verb]) => noun === "window" && verb === "new");
  // The rows filled as the current one, by what's written in them.
  const filled = async () => {
    await frame();
    return screen
      .captureSpans()
      .lines.filter(({ spans }) => spans.some(({ bg }) => rgbToHex(bg) === COLOR.row))
      .map(({ spans }) => spans.map(({ text }) => text).join(""));
  };

  beforeEach(async () => {
    writeBot("inbox.md", bot("Inbox", "0 10 * * *"));
    await checkAt(at(4, 8, 1));
  });

  it("move between the bots, from the first, and fill the one they act on", async () => {
    expect(await filled()).toEqual([]);
    await press("ARROW_DOWN");
    expect((await filled()).join("\n")).toContain("Check GitHub");
    await press("ARROW_DOWN");
    await press("ARROW_DOWN"); // no further than the last
    expect((await filled()).join("\n")).toContain("Inbox");
    expect((await filled()).join("\n")).not.toContain("Check GitHub");
    await press("ARROW_UP");
    expect((await filled()).join("\n")).toContain("Check GitHub");
  });

  it("fill the bot the mouse is over, as the PR list does, and move on from it", async () => {
    const lines = (await frame()).split("\n");
    const y = lines.findIndex((line) => line.includes("Inbox"));
    await screen.mockMouse.moveTo(lines[y]?.indexOf("Inbox") ?? -1, y);
    await settle();
    expect((await filled()).join("\n")).toContain("Inbox");
    expect((await filled()).join("\n")).not.toContain("Check GitHub");
    await press("ARROW_UP");
    expect((await filled()).join("\n")).toContain("Check GitHub");
    await press("RETURN");
    expect(started()).toEqual(["Check GitHub"]);
  });

  it("start from the last bot going up", async () => {
    await press("ARROW_UP");
    expect((await filled()).join("\n")).toContain("Inbox");
  });

  it("run a bot with enter, and edit it with e", async () => {
    await press("ARROW_DOWN");
    await press("RETURN");
    expect(started()).toEqual(["Check GitHub"]);
    await press("ARROW_DOWN");
    await press("e");
    expect(asked()?.at(-1)).toBe("Use the rex-bots skill to help me edit the bot in inbox.md.");
  });

  it("do nothing on a row until one is picked", async () => {
    await press("RETURN");
    await press("e");
    expect(calls.filter(([, , verb]) => verb === "new")).toEqual([]);
  });

  it("edit a file with a mistake with enter, as it can't run", async () => {
    writeBot("github.md", "Check my PRs.");
    await checkAt(at(4, 8, 2));
    await press("ARROW_DOWN");
    await press("RETURN");
    expect(asked()?.at(-1)).toBe("Use the rex-bots skill to help me edit the bot in github.md.");
  });

  it("make a bot with n", async () => {
    await press("n");
    expect(asked()?.at(-1)).toBe("Use the rex-bots skill to help me create a bot.");
  });

  it("add the example with enter when there are no bots", async () => {
    rmSync(inHome(".config/rex-bots"), { recursive: true });
    await checkAt(at(4, 10));
    await press("ARROW_DOWN");
    await press("RETURN");
    expect(await frame()).toContain("Next: Fri Dec 04 13:00");
  });

  it("are named at the foot of the screen, with what enter does on the row", async () => {
    expect(await frame()).toMatch(/↑↓ Move +n New bot +q Quit/);
    await press("ARROW_DOWN");
    expect(await frame()).toMatch(/↑↓ Move +enter Run now +e Edit +n New bot +q Quit/);
  });

  it("do nothing with Ctrl or Meta held", async () => {
    for (const modifier of [{ ctrl: true }, { meta: true }]) {
      screen.mockInput.pressKey("n", modifier);
      await settle();
    }
    expect(asked()).toBeUndefined();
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

  it("opens a new tab like the schedule does while the bot's last run hasn't finished", async () => {
    rex.tabs = { "Check GitHub": "working" };
    ownTabs("github.md", "Check GitHub");
    await click("Run now");
    expect(started()).toEqual(["Check GitHub"]);
    expect(rex.closed).toEqual([]);
  });

  it("says why when the bot can't start", async () => {
    rex.error = "no such folder";
    await click("Run now");
    expect(await frame()).toContain("Check GitHub didn't start. Rex: no such folder");
  });

  it("doesn't start the bot twice when it's pressed twice", async () => {
    const lines = (await frame()).split("\n");
    const y = lines.findIndex((line) => line.includes("Run now"));
    const x = lines[y]?.indexOf("Run now") ?? -1;
    await Promise.all([screen.mockMouse.click(x, y), screen.mockMouse.click(x, y)]);
    await settle();
    expect(started()).toEqual(["Check GitHub"]);
    expect(await frame()).toContain("Check GitHub started less than a minute ago.");
  });

  // Claude says nothing, or that it's idle, until it starts on the prompt.
  it("waits for a bot that has only just started, before its tab says it's busy", async () => {
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
    rex.tabs = { "Check GitHub": "idle" };
    calls = [];
    await click("Run now");
    expect(started()).toEqual([]);
    expect(await frame()).toContain("Check GitHub started less than a minute ago.");
    now = at(4, 9, 1);
    await click("Run now");
    expect(started()).toEqual(["Check GitHub"]);
  });

  it("isn't undone by a check that read the runs before it", async () => {
    const found = Promise.withResolvers<void>();
    rex.finding = found.promise;
    const checking = checkAt(at(4, 8)); // reads the runs, then looks for the background program
    await settle();
    await click("Run now");
    found.resolve();
    await checking;
    await settle();
    expect(started()).toEqual(["Check GitHub"]);
    expect(await frame()).toContain("Last: Fri Dec 04 08:00");
  });

  it("leaves the run it started alone when the bot's time comes moments later", async () => {
    now = new Date(2026, 11, 4, 8, 59, 50);
    await click("Run now");
    expect(started()).toEqual(["Check GitHub"]);
    rex.tabs = { "Check GitHub": "idle" };
    await checkAt(at(4, 9));
    expect(started()).toEqual([]);
    expect(rex.closed).toEqual([]);
  });

  it("says so when the bot's file has a mistake or has gone since the list last looked", async () => {
    writeBot("github.md", "Check my PRs.");
    await click("Run now");
    expect(started()).toEqual([]);
    expect(await frame()).toContain(
      "github.md has a mistake: The file must start with its settings, between two --- lines.",
    );
    rmSync(inHome(".config/rex-bots/github.md"));
    await click("Run now");
    expect(await frame()).toContain("There's no bot in github.md.");
  });

  it("tells the bot you started it by hand, not its schedule", async () => {
    const role = () => {
      const call = calls.find(([, noun, verb]) => noun === "window" && verb === "new") ?? [];
      return call[call.indexOf("--append-system-prompt") + 1] ?? "";
    };
    await click("Run now");
    expect(role()).toContain("the user started you by hand");
    expect(role()).not.toContain("started you on your schedule");
    await checkAt(at(4, 9));
    expect(role()).toContain("started you on your schedule");
  });

  it("isn't offered for a file with a mistake", async () => {
    writeBot("github.md", "Check my PRs.");
    await checkAt(at(4, 8));
    expect(await frame()).toContain("Edit");
    expect(await frame()).not.toContain("Run now");
  });
});

describe("a bot's new run", () => {
  const tab = (at: number) => `window:Check GitHub:${at}`;
  const closes = () => calls.filter(([, noun, verb]) => noun === "window" && verb === "close");
  const LIST = { app: "rex-bots", state: "idle" }; // the list reports to Rex too, but isn't Claude

  it("closes the bot's earlier tabs where Claude has finished, once its new tab is open", async () => {
    rex.tabs = { "Check GitHub": ["done", "error", "done"] };
    ownTabs("github.md", "Check GitHub");
    rex.opens = "idle"; // Claude in the new tab can say so before it starts on the prompt
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
    expect(rex.closed).toEqual([tab(0), tab(1), tab(2)]);
    const opened = calls.findIndex(([, noun, verb]) => noun === "window" && verb === "new");
    expect(calls.indexOf(closes()[0] ?? [])).toBeGreaterThan(opened);
  });

  // Claude says it's idle while it waits for your next message, and before it starts on its
  // prompt, so an idle tab may be one you're using or a run that has only just started.
  it("leaves a tab where Claude is idle", async () => {
    rex.tabs = { "Check GitHub": ["done", "idle"] };
    ownTabs("github.md", "Check GitHub");
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
    expect(rex.closed).toEqual([tab(0)]);
  });

  it("leaves the tab you last looked at in the Bots session, even when Claude has finished", async () => {
    rex.tabs = { "Check GitHub": ["done", "done"] };
    ownTabs("github.md", "Check GitHub");
    rex.active = tab(1);
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
    expect(rex.closed).toEqual([tab(0)]);
  });

  it("leaves tabs where Claude is busy or isn't there, and other bots' tabs", async () => {
    writeBot("inbox.md", bot("Inbox", "30 9 * * *"));
    rex.tabs = { "Check GitHub": ["done", "done", null, LIST, "done"], Inbox: "done", Bots: LIST };
    ownTabs("github.md", "Check GitHub");
    // While the new tab opens, you answer Claude in two of the earlier ones.
    rex.whileOpening = { ...rex.tabs, "Check GitHub": ["working", "blocked", null, LIST, "done"] };
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
    expect(rex.closed).toEqual([tab(4)]);
  });

  it("closes nothing when it can't start", async () => {
    rex.tabs = { "Check GitHub": "done" };
    ownTabs("github.md", "Check GitHub");
    rex.error = "no such folder";
    await checkAt(at(4, 9));
    expect(await frame()).toContain("Check GitHub didn't start. Rex: no such folder");
    expect(closes()).toEqual([]);
  });

  it("still counts as started when a tab can't be closed, and closes the rest", async () => {
    rex.tabs = { "Check GitHub": ["done", "done"] };
    ownTabs("github.md", "Check GitHub");
    rex.cantClose = tab(0);
    await checkAt(at(4, 9));
    expect(closes().some((argv) => argv.includes(tab(0)))).toBe(true);
    expect(rex.closed).toEqual([tab(1)]);
    const runs = JSON.parse(read(".local/state/rex-bots/runs.json"));
    expect(runs["github.md"]).toMatchObject({ lastRun: at(4, 9).toISOString(), error: null });
    expect(await frame()).not.toContain("didn't start");
    expect(statuses.at(-1)).toEqual({ state: "idle", app: "rex-bots" });
  });

  it.each([
    ["at its time", () => checkAt(at(4, 9))],
    ["by Run now", () => click("Run now")],
    [
      "at its time with the list closed",
      async () => {
        screen.renderer.destroy();
        await (await background()).tickAt(at(4, 9));
      },
    ],
  ])("closes them the same way when it starts %s", async (_how, startIt) => {
    rex.tabs = { "Check GitHub": ["done", null] };
    ownTabs("github.md", "Check GitHub");
    await startIt();
    expect(started()).toEqual(["Check GitHub"]);
    expect(rex.closed).toEqual([tab(0)]);
  });

  // Tabs from before rex-bots recorded its runs' tabs, or that you named after the bot yourself.
  it("leaves a finished tab with the bot's name that its runs didn't open", async () => {
    rex.tabs = { "Check GitHub": ["done", "done"] };
    ownTabs("github.md", "Check GitHub");
    rex.tabs = { "Check GitHub": ["done", "done", "done"] }; // you open one and name it so
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
    expect(rex.closed).toEqual([tab(0), tab(1)]);
  });

  it("forgets the tabs it closed and those you closed, and keeps the rest", async () => {
    rex.tabs = { "Check GitHub": ["done", "working", "done"] };
    ownTabs("github.md", "Check GitHub");
    rex.closed = [tab(2)]; // you closed it
    await checkAt(at(4, 9));
    expect(rex.closed).toEqual([tab(2), tab(0)]);
    const runs = JSON.parse(read(".local/state/rex-bots/runs.json"));
    expect(runs["github.md"].tabs).toEqual([tab(1), tab(3)]);
  });

  it("records the tab it opens when it makes the Bots session", async () => {
    rex.session = false;
    await checkAt(at(4, 9));
    expect(calls.some(([, verb, label]) => verb === "new" && label === "Bots")).toBe(true);
    const runs = JSON.parse(read(".local/state/rex-bots/runs.json"));
    expect(runs["github.md"].tabs).toEqual([tab(0)]);
  });
});

describe("a bot whose folder isn't there", () => {
  it("doesn't start, as Rex would start Claude in the home folder instead, and says why", async () => {
    rmSync(inHome("work"), { recursive: true });
    await checkAt(at(4, 9));
    expect(started()).toEqual([]);
    const why = `Its folder, ${inHome("work")}, isn't there.`;
    expect(JSON.parse(read(".local/state/rex-bots/runs.json"))["github.md"].error).toBe(why);
    expect(await frame()).toContain("Check GitHub didn't start. Its folder,");
    await click("Run now");
    expect(started()).toEqual([]);
  });
});

describe("a bot with another agent", () => {
  const withAgent = (agent: string, tab = "new") =>
    `---\nname: Check GitHub\nschedule: "0 9 * * 1-5"\nfolder: ~/work\nagent: ${agent}\ntab: ${tab}\n---\nCheck my PRs.\n`;
  const tab = (at: number) => `window:Check GitHub:${at}`;
  const newTab = () => calls.find(([, noun, verb]) => noun === "window" && verb === "new");

  it("starts that agent, told it's a bot at the start of its prompt", async () => {
    writeBot("github.md", withAgent("codex"));
    await checkAt(at(4, 9));
    const call = newTab() ?? [];
    expect(call.slice(-3, -1)).toEqual(["--", "/bin/codex"]);
    expect(call.at(-1)).toMatch(
      /^You're the "Check GitHub" bot.*rex-bots skill.*\n\nCheck my PRs\.$/s,
    );
  });

  it("closes its finished tabs, as for Claude, when the agent says it has finished", async () => {
    writeBot("github.md", withAgent("codex"));
    rex.tabs = {
      "Check GitHub": [
        { app: "codex", state: "done" },
        { app: "codex", state: "working" },
      ],
    };
    ownTabs("github.md", "Check GitHub");
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
    expect(rex.closed).toEqual([tab(0)]);
  });

  it("takes no other program's word for whether it has finished", async () => {
    writeBot("github.md", withAgent("codex"));
    rex.tabs = { "Check GitHub": [{ app: "make", state: "done" }] };
    ownTabs("github.md", "Check GitHub");
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
    expect(rex.closed).toEqual([]);
  });

  it("can't keep one tab when the agent doesn't say when it has finished", async () => {
    writeBot("github.md", withAgent("gemini", "same"));
    await checkAt(at(4, 9));
    expect(started()).toEqual([]);
    expect((await frame()).replace(/\s+/g, " ")).toContain(
      '"tab: same" needs an agent that says when it has finished',
    );
  });

  it("says when its agent isn't installed", async () => {
    writeBot("github.md", withAgent("pi"));
    installed = (program) => (program === "pi" ? null : onPath(program));
    await checkAt(at(4, 9));
    expect(started()).toEqual([]);
    expect(JSON.parse(read(".local/state/rex-bots/runs.json"))["github.md"]?.error).toBe(
      "pi is not on PATH.",
    );
  });
});

describe("a bot that keeps one tab", () => {
  const SAME = `---\nname: Check GitHub\nschedule: "0 9 * * 1-5"\nfolder: ~/work\ntab: same\n---\nCheck my PRs.\n`;
  const tab = (at: number) => `window:Check GitHub:${at}`;
  const runs = () => JSON.parse(read(".local/state/rex-bots/runs.json"));
  beforeEach(async () => {
    writeBot("github.md", SAME);
    await checkAt(at(4, 8, 1));
  });

  it("opens its tab at its first run", async () => {
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
    expect(runs()["github.md"].tabs).toEqual([tab(0)]);
  });

  it.each([
    ["done", "on your schedule", () => checkAt(at(7, 9))],
    ["error", "on your schedule", () => checkAt(at(7, 9))],
    ["done", "by hand", () => click("Run now")],
  ])(
    "continues the conversation in its tab once Claude there says %s, started %s",
    async (state, how, startIt) => {
      rex.tabs = { "Check GitHub": state };
      ownTabs("github.md", "Check GitHub");
      calls = [];
      await startIt();
      expect(started()).toEqual([]);
      expect(rex.closed).toEqual([]);
      const who =
        how === "by hand"
          ? "The user started this run by hand."
          : "rex-bots started this run on your schedule.";
      expect(sent).toEqual([{ block: "Check GitHub:0", text: `${who}\n\nCheck my PRs.` }]);
      expect(runs()["github.md"]).toMatchObject({ error: null, tabs: [tab(0)] });
    },
  );

  it.each([
    ["working", "working"],
    ["waiting for you", "blocked"],
    ["idle", "idle"],
    ["nothing yet", null],
  ] as const)(
    "waits while Claude in its tab says %s, then runs once it's done",
    async (_what, state) => {
      rex.tabs = { "Check GitHub": state };
      ownTabs("github.md", "Check GitHub");
      await checkAt(at(4, 9));
      await checkAt(at(7, 9)); // another time comes and goes
      expect([started(), sent]).toEqual([[], []]);
      expect(await frame()).toContain("Next: waits for its tab");
      rex.tabs = { "Check GitHub": "done" };
      await checkAt(at(7, 9, 30));
      expect(sent).toHaveLength(1);
      await checkAt(at(7, 10));
      expect(sent).toHaveLength(1);
    },
  );

  it("counts a run whose prompt Rex didn't answer about in time, so it isn't sent twice", async () => {
    rex.tabs = { "Check GitHub": "done" };
    ownTabs("github.md", "Check GitHub");
    [rex.stuck, rex.hangs] = [Promise.withResolvers(), "rex send"];
    void checkAt(at(4, 9));
    await settle(); // Rex is asked to send it
    rex.stuck.resolve(); // the time a rex call has is up
    await settle();
    expect(runs()["github.md"].lastRun).toBe(at(4, 9).toISOString());
    delete rex.hangs;
    await checkAt(at(4, 9, 30));
    expect(sent).toEqual([]);
  });

  describe("once its file chooses another agent", () => {
    const CODEX = SAME.replace("tab: same", "agent: codex\ntab: same");
    beforeEach(() => writeBot("github.md", CODEX));

    it("opens a tab with that agent, and closes the old one once it has finished", async () => {
      rex.tabs = { "Check GitHub": "done" }; // Claude's, from before
      ownTabs("github.md", "Check GitHub");
      await checkAt(at(4, 9));
      expect(sent).toEqual([]);
      expect(started()).toEqual(["Check GitHub"]);
      const call = calls.find(([, noun, verb]) => noun === "window" && verb === "new");
      expect(call).toContain("/bin/codex");
      expect(rex.closed).toEqual([tab(0)]);
      expect(runs()["github.md"].tabs).toEqual([tab(1)]);
    });

    it("doesn't wait for the old agent, and leaves its tab while it's busy", async () => {
      rex.tabs = { "Check GitHub": "working" };
      ownTabs("github.md", "Check GitHub");
      await checkAt(at(4, 9));
      expect(started()).toEqual(["Check GitHub"]);
      expect(rex.closed).toEqual([]);
    });

    it("continues in the new agent's tab after that", async () => {
      rex.tabs = { "Check GitHub": ["done", { app: "codex", state: "done" }] };
      ownTabs("github.md", "Check GitHub");
      await checkAt(at(4, 9));
      expect(started()).toEqual([]);
      expect(sent).toHaveLength(1);
    });

    it("still waits in its tab while no agent there has said anything yet", async () => {
      rex.tabs = { "Check GitHub": null };
      ownTabs("github.md", "Check GitHub");
      await checkAt(at(4, 9));
      expect([started(), sent]).toEqual([[], []]);
    });
  });

  it("says why rex-bots run waits while its tab is in use", async () => {
    rex.tabs = { "Check GitHub": "working" };
    ownTabs("github.md", "Check GitHub");
    expect(await command("run", "github.md")).toEqual({
      text: "Check GitHub's tab is still in use, so it runs when Claude there finishes.",
      code: 1,
    });
    expect(sent).toEqual([]);
  });

  it("says why Run now waits while its tab is in use", async () => {
    rex.tabs = { "Check GitHub": "working" };
    ownTabs("github.md", "Check GitHub");
    await click("Run now");
    expect([started(), sent]).toEqual([[], []]);
    expect(await frame()).toContain(
      "Check GitHub's tab is still in use, so it runs when Claude there finishes.",
    );
  });

  it("opens a new tab when you've closed its tab", async () => {
    rex.tabs = { "Check GitHub": "done" };
    ownTabs("github.md", "Check GitHub");
    rex.closed = [tab(0)];
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
    expect(sent).toEqual([]);
    expect(runs()["github.md"].tabs).toEqual([tab(1)]);
  });

  it("keeps its newest tab, and closes the rest once finished, when it had one for each run", async () => {
    rex.tabs = { "Check GitHub": ["done", "done"] };
    ownTabs("github.md", "Check GitHub");
    await checkAt(at(4, 9));
    expect(sent.map(({ block }) => block)).toEqual(["Check GitHub:1"]);
    expect(rex.closed).toEqual([tab(0)]);
    expect(runs()["github.md"].tabs).toEqual([tab(1)]);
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

  it("doesn't hold up the list as it opens when Rex doesn't answer whether it is", async () => {
    screen.renderer.destroy();
    [rex.stuck, rex.hangs] = [Promise.withResolvers(), "rex --autostart=false server status"];
    rex.stuck.resolve(); // each call's time is up at once
    const opened = await Promise.race([open().then(() => true), Bun.sleep(2000).then(() => false)]);
    expect(opened).toBe(true);
    expect(await frame()).toContain("Rex didn't answer in time.");
  });

  // The list was open before Rex was found too old, so what's shown is the bot's own reason.
  it.each([
    ["at its time", () => checkAt(at(4, 9))],
    ["by Run now", () => click("Run now")],
  ])("is the reason a bot gives for not starting %s", async (_how, startIt) => {
    await startIt();
    // The reason wraps beside the bot's icon, after the version's dash.
    const shown = await frame();
    expect(shown).toContain("needs a newer Rex than 0.1.0-");
    expect(shown).toContain("preview.25. Update Rex");
    expect(await frame()).not.toContain("unknown flag");
    const runs = JSON.parse(read(".local/state/rex-bots/runs.json"));
    expect(runs["github.md"]?.error).toStartWith("This needs a newer Rex than 0.1.0-preview.25.");
  });
});

// After the Rex app updates, its new rex command passes --env on, but the server still running
// starts the program without the variables.
describe("a Rex server too old to start Claude, behind a newer rex command", () => {
  beforeEach(() => {
    rex.server = "0.1.0-preview.25";
  });

  it.each([
    ["at its time", () => checkAt(at(4, 9))],
    ["by Run now", () => click("Run now")],
  ])("keeps a bot from starting %s, and says why", async (_how, startIt) => {
    await startIt();
    expect(started()).toEqual([]);
    const runs = JSON.parse(read(".local/state/rex-bots/runs.json"));
    expect(runs["github.md"]?.error).toStartWith("This needs a newer Rex than 0.1.0-preview.25.");
  });

  it("starts a bot once the server is new enough", async () => {
    rex.server = "0.1.0-preview.26";
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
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

  it("the program finishes starting a bot before it stops when it's told to", async () => {
    const told = Promise.withResolvers<void>();
    const program = await background({ told: told.promise });
    rex.opening = Promise.withResolvers();
    const ticked = program.tickAt(at(4, 9));
    await settle(); // Rex is opening the tab
    told.resolve();
    let ended = false;
    void program.ended.then(() => {
      ended = true;
    });
    await settle();
    expect(ended).toBe(false);
    rex.opening.resolve();
    await ticked;
    await program.ended;
    expect(started()).toEqual(["Check GitHub"]);
    const runs = JSON.parse(read(".local/state/rex-bots/runs.json"));
    expect(runs["github.md"]).toMatchObject({ lastRun: at(4, 9).toISOString(), error: null });
    expect(program.ticking()).toBe(false);
  });

  it("the program still starts bots after Rex didn't answer as one started", async () => {
    writeBot("inbox.md", bot("Inbox", "30 9 * * *"));
    const program = await background();
    rex.stuck = Promise.withResolvers();
    void program.tickAt(at(4, 9));
    await settle(); // Rex is asked to open the tab
    rex.stuck.resolve(); // the time a rex call has is up
    await settle();
    delete rex.stuck;
    await program.tickAt(at(4, 9, 30));
    expect(started()).toEqual(["Check GitHub"]); // as Rex has no tab for it
    await program.tickAt(at(4, 9, 31));
    expect(started()).toEqual(["Inbox"]);
  });

  // A folder in place of the file stops it being written, even for root.
  it("the program still starts bots when it can't record its PID", async () => {
    mkdirSync(inHome(".local/state/rex-bots/background.pid"), { recursive: true });
    const program = await background();
    await program.tickAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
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

describe("a program rex-bots runs", () => {
  // So a start that asks Rex always ends, and lets the next one go.
  it("is stopped when it doesn't answer in the time it's given", async () => {
    const begun = performance.now();
    const result = await runProgram(["sleep", "10"], { timeoutMs: 100 });
    expect(result.code).toBe(TIMED_OUT);
    expect(performance.now() - begun).toBeLessThan(2000);
  });

  // As when a program it started holds on to its output.
  it("isn't said to have run out of time when it ended in time, though its output came after", async () => {
    const result = await runProgram(["/bin/sh", "-c", "sleep 0.5 & exit 3"], { timeoutMs: 100 });
    expect(result.code).toBe(3);
  });
});

describe("the list and the background program checking at once", () => {
  // As when the list's half-minute and the program's come at the same moment. claude: where the
  // background program finds Claude.
  async function bothCheckAt(time: Date, claude: string | null = "/bin/claude") {
    const program = await background({ claude });
    [now, calls] = [time, []];
    await Promise.all([check(), program.tick()]);
    await settle();
  }
  const sessionsMade = () => calls.filter(([, verb, label]) => verb === "new" && label === "Bots");

  it("start a bot that's due once", async () => {
    await bothCheckAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
    const runs = JSON.parse(read(".local/state/rex-bots/runs.json"));
    expect(runs["github.md"]).toMatchObject({ lastRun: at(4, 9).toISOString(), error: null });
  });

  it("make one Bots session for two bots that are due", async () => {
    rex.session = false;
    writeBot("inbox.md", bot("Inbox"));
    await checkAt(at(4, 8, 1)); // the list sees Inbox
    await bothCheckAt(at(4, 9));
    expect(sessionsMade()).toHaveLength(1);
  });

  it("make one Bots session when one starts a bot and the other opens the list", async () => {
    [rex.session, rex.slowToMake] = [false, true];
    writeBot("inbox.md", bot("Inbox"));
    await checkAt(at(4, 8, 1)); // the list sees Inbox
    await bothCheckAt(at(4, 9), null);
    expect(sessionsMade()).toHaveLength(1);
  });
});

describe("another program starting a bot", () => {
  it("holds off this one's starts until it has finished, even when it stops halfway", async () => {
    const other = await anotherStarting();
    try {
      await checkAt(at(4, 9));
      expect(started()).toEqual([]);
    } finally {
      other.kill("SIGKILL");
      await other.exited;
    }
    await checkAt(at(4, 9, 1));
    expect(started()).toEqual(["Check GitHub"]);
  });

  it("still holds off this one's starts once it has taken over a lock this one held too long", async () => {
    writeBot("inbox.md", bot("Inbox", "30 9 * * *"));
    rex.opening = Promise.withResolvers();
    void checkAt(at(4, 9));
    await settle(); // the list is starting Check GitHub, and Rex is slow to open its tab
    const long = new Date(Date.now() - 3 * 60_000);
    utimesSync(inHome(".local/state/rex-bots/starting.lock"), long, long);
    const other = await anotherStarting();
    try {
      rex.opening.resolve();
      await settle(); // the list's start ends
      await checkAt(at(4, 9, 30));
      expect(started()).toEqual([]);
    } finally {
      other.kill("SIGKILL");
      await other.exited;
    }
  });

  it("makes rex-bots run look at Rex again once it has finished", async () => {
    const other = await anotherStarting();
    try {
      calls = [];
      const asking = command("run", "github.md");
      await settle(); // rex-bots run waits for the other start
      rex.stopped = true; // Rex's server stops meanwhile
      other.kill("SIGKILL");
      expect(await asking).toEqual({
        text: "Rex can't be reached, so Check GitHub didn't start.",
        code: 1,
      });
      expect(calls.filter(([, verb]) => verb === "new")).toEqual([]);
    } finally {
      other.kill("SIGKILL");
      await other.exited;
    }
  });
});

describe("a program that stops while it starts a bot", () => {
  // Another rex-bots program runs Check GitHub at 9:00, and is killed once it has asked Rex to
  // open the bot's tab, as when you close the list's tab, or Rex's palette stops rex-bots run.
  async function killedOpening() {
    const other =
      await anotherProgram(`import { runBot } from ${JSON.stringify(join(import.meta.dir, "check.ts"))};
      const run = async (argv) => {
        if (argv.includes("new")) {
          console.log("starting");
          await new Promise(() => {});
        }
        return { code: 0, stdout: "{}", stderr: "" };
      };
      const now = () => new Date(${at(4, 9).getTime()});
      await runBot({ run, home: process.env.HOME, which: (p) => "/bin/" + p, now }, "github.md");`);
    other.kill("SIGKILL");
    await other.exited;
  }

  it("counts the run once the bot's tab has opened, so the bot doesn't start again", async () => {
    await killedOpening();
    rex.tabs = { "Check GitHub": "idle" }; // Rex opened it anyway
    await checkAt(new Date(2026, 11, 4, 9, 0, 30));
    expect(started()).toEqual([]);
    await checkAt(at(4, 9, 2));
    expect(started()).toEqual([]);
    const runs = JSON.parse(read(".local/state/rex-bots/runs.json"));
    expect(runs["github.md"]).toMatchObject({ lastRun: at(4, 9).toISOString(), error: null });
  });

  it("counts the run once Rex says which tabs there are, when it didn't at first", async () => {
    await killedOpening();
    rex.tabs = { "Check GitHub": "idle" }; // Rex opened it anyway
    [rex.stuck, rex.hangs] = [Promise.withResolvers(), "rex window ls"];
    void checkAt(new Date(2026, 11, 4, 9, 0, 30));
    await settle(); // Rex is asked
    rex.stuck.resolve(); // the time a rex call has is up
    await settle();
    expect(started()).toEqual([]);
    delete rex.stuck;
    await checkAt(new Date(2026, 11, 4, 9, 0, 45));
    expect(started()).toEqual([]);
    const runs = JSON.parse(read(".local/state/rex-bots/runs.json"));
    expect(runs["github.md"]).toMatchObject({ lastRun: at(4, 9).toISOString(), error: null });
  });

  it("doesn't count the run when the bot's tab didn't open, so the bot still starts", async () => {
    await killedOpening();
    await checkAt(new Date(2026, 11, 4, 9, 0, 30));
    expect(started()).toEqual(["Check GitHub"]);
  });
});

describe("a bot that can't start with the list closed", () => {
  beforeEach(() => screen.renderer.destroy());
  // The list's tab runs the program itself, with the background program's PATH.
  const LIST = ["--shell=none", "--env", "PATH", "--", "rex-bots"];
  const listOpened = () => calls.filter((argv) => argv[0] === "rex" && argv.at(-1) === "rex-bots");
  const reason = () => JSON.parse(read(".local/state/rex-bots/runs.json"))["github.md"]?.error;

  it("opens the list in the Bots session, without taking you there", async () => {
    const program = await background({ claude: null });
    await program.tickAt(at(4, 9));
    expect(listOpened()).toEqual([
      ["rex", "window", "new", "Bots", "--focus=false", "-s", "session:bots", ...LIST],
    ]);
    expect(reason()).toBe("claude is not on PATH.");
  });

  it("makes the Bots session with the list as its first tab when there isn't one", async () => {
    rex.session = false;
    const program = await background({ claude: null });
    await program.tickAt(at(4, 9));
    expect(listOpened()).toEqual([["rex", "new", "Bots", "--window", "Bots", ...LIST]]);
  });

  it.each([
    ["rex-bots", false],
    ["/opt/homebrew/bin/rex-bots", false],
    ["rex-bots background", true],
    ["/bin/zsh -c pgrep -fl rex-bots", true],
    ["less rex-bots", true],
  ])("leaves it to a list that's already running: %s", async (commandLine, opens) => {
    rex.processes = [commandLine];
    const program = await background({ claude: null });
    await program.tickAt(at(4, 9));
    expect(listOpened()).toHaveLength(opens ? 1 : 0);
  });

  it("opens it once for a failed start, not at each check after", async () => {
    const program = await background({ claude: null });
    await program.tickAt(at(4, 9));
    expect(listOpened()).toHaveLength(1);
    for (const minute of [1, 2]) {
      await program.tickAt(at(4, 9, minute));
      expect(listOpened()).toEqual([]);
      expect(reason()).toBe("claude is not on PATH.");
    }
  });

  it("doesn't keep the program waiting to open the list once it's told to stop", async () => {
    const told = Promise.withResolvers<void>();
    const program = await background({ told: told.promise });
    rex.opening = Promise.withResolvers();
    void program.tickAt(at(4, 9));
    await settle(); // Rex is opening Check GitHub's tab
    const long = new Date(Date.now() - 3 * 60_000);
    utimesSync(inHome(".local/state/rex-bots/starting.lock"), long, long);
    const other = await anotherStarting(); // and another program takes over the lock, as it's old
    try {
      rex.error = "no such folder";
      rex.opening.resolve(); // Check GitHub can't start
      await settle(); // and the program waits for the other start to finish, to open the list
      told.resolve();
      const stopped = await Promise.race([
        program.ended.then(() => true),
        Bun.sleep(2000).then(() => false),
      ]);
      expect(stopped).toBe(true);
      expect(listOpened()).toEqual([]);
    } finally {
      other.kill("SIGKILL");
      await other.exited;
    }
  });

  it("opens it when you close the list while the program waits for a start to open it", async () => {
    writeBot("inbox.md", bot("Inbox", "30 9 * * *"));
    rex.processes = ["rex-bots"]; // the list is open
    const program = await background();
    const [first, then] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    rex.opening = first;
    void program.tickAt(at(4, 9)); // Rex is opening Check GitHub's tab
    await settle();
    const asking = command("run", "inbox.md"); // and you start Inbox meanwhile
    await settle();
    [rex.opening, rex.error] = [then, "no such folder"];
    first.resolve(); // Check GitHub can't start
    await settle(); // and the program waits for Inbox's start, to open the list
    rex.processes = []; // and you close the list
    delete rex.error;
    then.resolve();
    expect(await asking).toEqual({ text: "", code: 0 });
    await settle();
    expect(listOpened()).toHaveLength(1);
  });

  it("doesn't make a second Bots session when Rex doesn't say which sessions there are", async () => {
    const program = await background({ claude: null });
    const found = Promise.withResolvers<void>();
    rex.finding = found.promise; // the program looks for a list that's running first
    void program.tickAt(at(4, 9));
    await settle();
    [rex.stuck, rex.hangs] = [Promise.withResolvers(), "rex --autostart=false ls"];
    found.resolve();
    await settle(); // and then for the Bots session
    rex.stuck.resolve(); // the time a rex call has is up
    await settle();
    expect(listOpened()).toEqual([]);
  });

  it("opens it once for each reason, not each time the bot fails the same way", async () => {
    writeBot("github.md", bot("Check GitHub", "*/5 * * * *"));
    const program = await background({ claude: null });
    await program.tickAt(at(4, 8, 5));
    expect(listOpened()).toHaveLength(1);
    await program.tickAt(at(4, 8, 10));
    expect(calls.filter(([, noun, verb]) => noun === "window" && verb === "new")).toEqual([]);
    expect(reason()).toBe("claude is not on PATH.");
  });

  it("opens it once for a reason, not again when another bot fails the same way", async () => {
    writeBot("inbox.md", bot("Inbox", "30 9 * * *"));
    const program = await background({ claude: null });
    await program.tickAt(at(4, 9));
    expect(listOpened()).toHaveLength(1);
    await program.tickAt(at(4, 9, 30));
    expect(listOpened()).toEqual([]);
  });

  it("tries again when the bot next fails, if the list couldn't open", async () => {
    writeBot("github.md", bot("Check GitHub", "*/5 * * * *"));
    const program = await background({ claude: null });
    rex.error = "the session is busy";
    await program.tickAt(at(4, 8, 5));
    expect(listOpened()).toHaveLength(1);
    rex.error = "";
    await program.tickAt(at(4, 8, 10));
    expect(listOpened()).toHaveLength(1);
  });

  it("opens it again for a reason once the bot has started since", async () => {
    writeBot("github.md", bot("Check GitHub", "*/5 * * * *"));
    const program = await background({ claude: null });
    await program.tickAt(at(4, 8, 5));
    expect(listOpened()).toHaveLength(1);
    await (await background()).tickAt(at(4, 8, 10)); // another program, with claude
    expect(started()).toEqual(["Check GitHub"]);
    await program.tickAt(at(4, 8, 15));
    expect(listOpened()).toHaveLength(1);
  });

  it("opens it again for a reason once a bot has started since, though another bot still had it", async () => {
    writeBot("github.md", bot("Check GitHub", "*/5 * * * *"));
    writeBot("weekly.md", bot("Weekly", "6 8 * * *"));
    const program = await background({ claude: null });
    await program.tickAt(at(4, 8, 5));
    expect(listOpened()).toHaveLength(1);
    await program.tickAt(at(4, 8, 6)); // Weekly can't start for the same reason
    expect(listOpened()).toEqual([]);
    await (await background()).tickAt(at(4, 8, 10)); // another program, with claude
    expect(started()).toEqual(["Check GitHub"]);
    await program.tickAt(at(4, 8, 15)); // claude has gone again
    expect(listOpened()).toHaveLength(1);
  });

  it("doesn't open it for a reason the list has already shown", async () => {
    await open();
    rex.error = "no such folder";
    await click("Run now");
    screen.renderer.destroy();
    const program = await background();
    await program.tickAt(at(4, 9));
    expect(reason()).toBe("Rex: no such folder");
    expect(listOpened()).toEqual([]);
  });

  it("carries on when the list can't open either, and keeps why the bot didn't start", async () => {
    rex.old = true; // the rex command is too old to give the list its PATH
    rex.server = "1.0.2-preview.1"; // but the server isn't, so the bot gets as far as claude
    writeBot("inbox.md", bot("Inbox", "30 9 * * *"));
    const program = await background({ claude: null });
    await program.tickAt(at(4, 9));
    expect(listOpened()).toHaveLength(1);
    expect(reason()).toBe("claude is not on PATH.");
    await program.tickAt(at(4, 9, 30));
    expect(listOpened()).toHaveLength(1); // for Inbox
    expect(program.ticking()).toBe(true);
    expect(reason()).toBe("claude is not on PATH.");
  });
});

describe("the list", () => {
  it("goes on checking when pgrep doesn't answer as it looks for the program that starts bots", async () => {
    [rex.stuck, rex.hangs] = [Promise.withResolvers(), "pgrep"];
    rex.stuck.resolve(); // each call's time is up at once
    const checked = await Promise.race([
      checkAt(at(4, 8, 1)).then(() => true),
      Bun.sleep(2000).then(() => false),
    ]);
    expect(checked).toBe(true);
    expect(await frame()).toContain("pgrep didn't answer in time.");
    delete rex.stuck;
    await click("Run now");
    expect(started()).toEqual(["Check GitHub"]);
  });

  it("doesn't start Rex's server again once it has stopped", async () => {
    rex.stopped = true;
    await checkAt(at(4, 9));
    await sessionEvent({ type: "session_created", payload: { session: { label: "Bots" } } });
    const asked = calls.filter(([program]) => program === "rex");
    expect(asked.length).toBeGreaterThan(1);
    expect(asked.filter((argv) => argv[1] !== "--autostart=false")).toEqual([]);
  });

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

describe("the example bot", () => {
  const SETTINGS = ".config/rex-bots/.claude/settings.local.json";
  const ALLOWED = `{
  "permissions": {
    "allow": [
      "Bash(gh search prs:*)",
      "Bash(gh pr view:*)"
    ]
  }
}
`;
  async function offered(width = 100) {
    rmSync(inHome(".config/rex-bots"), { recursive: true });
    screen.renderer.destroy();
    await open({ width });
    await checkAt(at(4, 10));
  }

  it("shows the whole warning about gh in a narrow pane", async () => {
    await offered(50);
    // As one line, wherever it wraps, which can be after a / in the folder's path.
    const shown = (await frame()).replace(/\s+/g, " ").replaceAll("/ ", "/");
    expect(shown).toContain(
      "Adding it lets Claude in ~/.config/rex-bots run gh search prs and gh pr view without asking.",
    );
  });

  it("says before you add it that Claude may run its gh commands without asking", async () => {
    await offered(80);
    const shown = await frame();
    for (const line of [
      "Check GitHub  Weekdays at 09:00, 13:00",
      "Lists what's waiting for you on GitHub.",
      "Adding it lets Claude in ~/.config/rex-bots run",
      "gh search prs and gh pr view without asking.",
    ]) {
      expect(shown).toContain(line);
    }
    expect(existsSync(inHome(SETTINGS))).toBe(false);
  });

  it("says Claude's settings in the bots' folder stay as they are, when there are some", async () => {
    await offered();
    mkdirSync(inHome(".config/rex-bots/.claude"), { recursive: true });
    writeFileSync(inHome(SETTINGS), '{ "permissions": { "allow": [] } }');
    await checkAt(at(4, 10, 1));
    const shown = (await frame()).replace(/\s+/g, " "); // as one line, wherever it wraps
    expect(shown).toContain(
      "Claude's settings in ~/.config/rex-bots are already there, so they stay as they are, and Claude may ask before it runs gh.",
    );
    expect(shown).not.toContain("without asking");
  });

  it("lets Claude run those two commands in the bots' folder once it's added", async () => {
    await offered();
    await click("  Add  ");
    expect(read(SETTINGS)).toBe(ALLOWED);
    expect(await frame()).toContain("Next: Fri Dec 04 13:00");
  });

  it("leaves a settings file that's already there as it was, and is still added", async () => {
    await offered();
    mkdirSync(inHome(".config/rex-bots/.claude"), { recursive: true });
    const yours = Buffer.from('{ "permissions": { "allow": [] } }\r\n\u00ff', "latin1");
    writeFileSync(inHome(SETTINGS), yours);
    await click("  Add  ");
    expect(readFileSync(inHome(SETTINGS)).equals(yours)).toBe(true);
    expect(await frame()).toContain("Next: Fri Dec 04 13:00");
  });

  // A file in place of the settings' folder stops them being written, even for root.
  it("says why when its settings can't be written, and can be added again", async () => {
    await offered();
    mkdirSync(inHome(".config/rex-bots"));
    writeFileSync(inHome(".config/rex-bots/.claude"), "");
    await click("  Add  ");
    expect(await frame()).toContain("settings.local.json can't be written (ENOTDIR).");
    expect(await frame()).toContain("No bots yet.");
    rmSync(inHome(".config/rex-bots/.claude"));
    await click("  Add  ");
    expect(read(SETTINGS)).toBe(ALLOWED);
    expect(await frame()).toContain("Next: Fri Dec 04 13:00");
  });

  it("says where .claude links to when that isn't there, rather than that something is", async () => {
    await offered(240);
    mkdirSync(inHome(".config/rex-bots"));
    symlinkSync(inHome("dotfiles/claude"), inHome(".config/rex-bots/.claude"));
    await click("  Add  ");
    const shown = (await frame()).replace(/\s+/g, ""); // wherever the paths wrap
    expect(shown).not.toContain("EEXIST");
    const why = `settings.local.json can't be written, as .claude links to ${inHome("dotfiles/claude")},`;
    expect(shown).toContain(why.replace(/\s+/g, ""));
  });

  // A disk that fills up as a file is written leaves it there, empty. Here a limit on how big a
  // file the program may write does it.
  it("keeps no settings it couldn't finish writing, so adding it again works", async () => {
    await offered();
    const script = `import { addExample } from "./files.ts";
      import { explain } from "../shared/program.ts";
      try { addExample(${JSON.stringify(home)}); } catch (e) { console.log(explain(e)); }`;
    const limited = 'trap "" XFSZ; ulimit -f 0; exec "$0" -e "$1"';
    const child = Bun.spawn(["/bin/sh", "-c", limited, process.execPath, script], {
      cwd: import.meta.dir,
      stdout: "pipe",
    });
    expect(await new Response(child.stdout).text()).toContain(
      "settings.local.json can't be written (EFBIG).",
    );
    expect(existsSync(inHome(SETTINGS))).toBe(false);
    expect(existsSync(inHome(".config/rex-bots/check-github.md"))).toBe(false);
    await click("  Add  ");
    expect(read(SETTINGS)).toBe(ALLOWED);
    expect(await frame()).toContain("Next: Fri Dec 04 13:00");
  });

  it("is added, and leaves its settings alone, when they link to a file that isn't there yet", async () => {
    await offered();
    mkdirSync(inHome(".config/rex-bots/.claude"), { recursive: true });
    symlinkSync(inHome("dotfiles/settings.local.json"), inHome(SETTINGS));
    await click("  Add  ");
    expect(readlinkSync(inHome(SETTINGS))).toBe(inHome("dotfiles/settings.local.json"));
    expect(await frame()).toContain("Next: Fri Dec 04 13:00");
  });

  it("says why, and isn't added, when a folder is where its settings go", async () => {
    await offered();
    mkdirSync(inHome(SETTINGS), { recursive: true });
    await click("  Add  ");
    expect(await frame()).toContain("settings.local.json can't be written (EISDIR).");
    expect(await frame()).toContain("No bots yet.");
  });
});

// The colors drawn on screen, as #rrggbb. A cell with no fill shows the terminal's background,
// and a blank cell's text color draws nothing, so neither counts. The test screen shows a cell
// nothing was ever drawn in as U+0A00.
const drawnColors = () =>
  new Set(
    screen
      .captureSpans()
      .lines.flatMap(({ spans }) => spans)
      .flatMap(({ text, fg, bg }) => [
        ...(text.replace(/[\s\u0a00]/g, "") === "" ? [] : [fg]),
        ...(bg.a === 0 ? [] : [bg]),
      ])
      .map((color) => rgbToHex(color)),
  );

// A terminal's colors, as it says them when its theme changes: Dracula's.
const DRACULA: TerminalColors = {
  palette: ["#21222c", "#ff5555", "#50fa7b", "#f1fa8c", "#bd93f9", "#ff79c6"],
  defaultForeground: "#f8f8f2",
  defaultBackground: "#282a36",
  cursorColor: null,
  mouseForeground: null,
  mouseBackground: null,
  tekForeground: null,
  tekBackground: null,
  highlightBackground: null,
  highlightForeground: null,
};

// Whether every color drawn is one of the theme's.
const inTheme = (theme: Theme) => {
  const parts = new Set<string>(Object.values(theme));
  return [...drawnColors()].every((color) => parts.has(color));
};

describe("colors", () => {
  it("come from the terminal's theme, and change with it, with a bot working", async () => {
    // At 80 columns, with no bot icons: an icon is a picture in its own colors, not the theme's.
    screen.renderer.destroy();
    await open({ width: 80 });
    ownTabs("github.md", "Check GitHub", 1);
    await claudeSays({ "Check GitHub": "working" });
    await frame(); // as reading the screen while it's drawn fails
    expect(inTheme(themeFrom(null, null))).toBe(true); // the test screen doesn't say its colors
    screen.renderer.emit("palette", DRACULA);
    await frame();
    expect(inTheme(themeFrom(DRACULA, null))).toBe(true);
    expect(drawnColors()).toContain(themeFrom(DRACULA, null).accent); // Working
  });
});

describe("a bot's row", () => {
  const BUSY = /Working|Waiting for you/;
  beforeEach(() => ownTabs("github.md", "Check GitHub", 3));

  it("says when its last run is working or waiting for you, as soon as Claude says so", async () => {
    await claudeSays({ "Check GitHub": "working" });
    expect(await frame()).toContain("Working");
    await claudeSays({ "Check GitHub": "blocked" });
    expect(await frame()).toContain("Waiting for you");
    expect(await frame()).not.toContain("Working");
    await claudeSays({ "Check GitHub": "done" });
    expect(await frame()).not.toMatch(BUSY);
  });

  it("says waiting for you when any of the bot's tabs is", async () => {
    for (const states of [
      ["working", "blocked"],
      ["blocked", "working", "done"],
    ]) {
      await claudeSays({ "Check GitHub": states });
      expect(await frame()).toContain("Waiting for you");
      expect(await frame()).not.toContain("Working");
    }
  });

  it.each(["constructor", "toString"])(
    "works for a bot named %s, a name every object has",
    async (name) => {
      writeBot("github.md", bot(name));
      await checkAt(at(4, 8, 1));
      expect(await frame()).toContain(name);
      expect(await frame()).not.toMatch(BUSY);
      ownTabs("github.md", name, 1);
      await claudeSays({ [name]: "working" });
      expect(await frame()).toContain("Working");
      await click("Run now");
      expect(started()).toEqual([name]);
    },
  );

  it.each([
    ["at its time", async () => void checkAt(at(4, 9))],
    ["by Run now", () => click("Run now")],
  ])(
    "says what Claude said while the bot started %s, not what it said before",
    async (_how, startIt) => {
      rex.tabs = { "Check GitHub": "done" };
      rex.opening = Promise.withResolvers();
      await startIt();
      await settle(); // Rex is opening the bot's new tab
      await claudeSays({ "Check GitHub": "working" }); // you answer Claude in its last run meanwhile
      expect(await frame()).toContain("Working");
      rex.opening.resolve();
      await settle();
      expect(started()).toEqual(["Check GitHub"]);
      expect(await frame()).toContain("Working");
    },
  );

  // The list counts each reason it finds as shown, so the background program doesn't open it.
  it("says why its bot didn't start, whatever else the list says", async () => {
    writeBot("inbox.md", bot("Inbox", "30 9 * * *"));
    await checkAt(at(4, 8, 1)); // the list sees Inbox
    rex.error = "no such folder";
    await checkAt(at(4, 9));
    rex.error = "no such session";
    await checkAt(at(4, 9, 30));
    await click("New bot"); // which goes wrong too
    expect(await frame()).toContain("Rex: no such session");
    expect(await frame()).toContain("Check GitHub didn't start. Rex: no such folder");
    expect(await frame()).toContain("Inbox didn't start. Rex: no such session");
  });

  it("is brought up to date at each check too", async () => {
    rex.tabs = { "Check GitHub": "working" };
    await checkAt(at(4, 8, 1));
    expect(await frame()).toContain("Working");
  });

  it("is brought up to date at a check that fails too", async () => {
    await claudeSays({ "Check GitHub": "working" });
    expect(await frame()).toContain("Working");
    rmSync(inHome(".local/state/rex-bots"), { recursive: true });
    writeFileSync(inHome(".local/state/rex-bots"), ""); // so the runs can't be saved
    rex.tabs = { "Check GitHub": "done" }; // as when Rex's events don't reach the list
    await checkAt(at(4, 8, 1));
    expect(await frame()).toContain("Unexpected error");
    expect(await frame()).not.toMatch(BUSY);
  });

  it("is brought up to date at each check after Rex didn't answer as the list read the tabs", async () => {
    [rex.stuck, rex.hangs] = [Promise.withResolvers(), "rex window ls"];
    await claudeSays({ "Check GitHub": "working" }); // the list reads the tabs, and Rex hangs
    rex.stuck.resolve(); // the time a rex call has is up
    await settle();
    delete rex.stuck;
    await checkAt(at(4, 8, 1));
    expect(await frame()).toContain("Working");
  });

  it("reads the bots' tabs once at each check", async () => {
    rex.tabs = { "Check GitHub": "working" };
    await checkAt(at(4, 8, 1));
    expect(await frame()).toContain("Working");
    const read = (verb: string) => calls.filter((argv) => argv.includes(verb));
    expect([read("ls").length, read("program_status").length]).toEqual([3, 1]); // clients, sessions, tabs
  });

  it.each([
    ["closed", { type: "session_destroyed", payload: { session_id: "session:bots" } }],
    [
      "renamed",
      {
        type: "session_event",
        payload: {
          session_id: "session:bots",
          event: { type: "session_label_changed", payload: { label: "Old bots" } },
        },
      },
    ],
  ])("follows the Bots session once it's made, and again after it's %s", async (_how, gone) => {
    screen.renderer.destroy();
    rex.session = false;
    await open();
    rex.session = true;
    const made = (id: string) => ({
      type: "session_created",
      payload: { session: { session_id: id, label: "Bots" } },
    });
    await sessionEvent(made("session:bots"));
    await claudeSays({ "Check GitHub": "working" });
    expect(await frame()).toContain("Working");
    rex.session = false;
    await sessionEvent(gone);
    expect(await frame()).not.toMatch(BUSY);
    expect(followers.has("session:bots")).toBe(false);
    [rex.session, rex.id] = [true, "session:bots2"];
    await sessionEvent(made("session:bots2"));
    await claudeSays({ "Check GitHub": "blocked" });
    expect(await frame()).toContain("Waiting for you");
  });

  it("follows the Bots session once it's made, after Rex didn't answer as the list looked for it", async () => {
    screen.renderer.destroy();
    rex.session = false;
    await open();
    rex.session = true;
    [rex.stuck, rex.hangs] = [Promise.withResolvers(), "rex --autostart=false ls"];
    rex.stuck.resolve(); // each call's time is up at once
    const made = { type: "session_created", payload: { session: { label: "Bots" } } };
    await sessionEvent(made); // the list looks for the Bots session, and Rex doesn't answer
    delete rex.stuck;
    await sessionEvent(made); // as when another session is made
    await claudeSays({ "Check GitHub": "working" });
    expect(await frame()).toContain("Working");
  });

  it("follows Rex's events again when the rex that follows them ends", async () => {
    await eventsEnd("session:bots");
    expect(followers.has("session:bots")).toBe(true);
    await claudeSays({ "Check GitHub": "working" });
    expect(await frame()).toContain("Working");
    await eventsEnd("server");
    expect(followers.has("server")).toBe(true);
    [rex.session, rex.id] = [true, "session:bots2"];
    await sessionEvent({ type: "session_created", payload: { session: { label: "Bots" } } });
    await claudeSays({ "Check GitHub": "blocked" });
    expect(await frame()).toContain("Waiting for you");
  });

  it("only changes what's shown: a bot that's due waits for the next check", async () => {
    now = at(4, 9);
    const runs = read(".local/state/rex-bots/runs.json");
    calls = [];
    await claudeSays({ "Check GitHub": "done" });
    await sessionEvent({ type: "session_created", payload: { session: { label: "Bots" } } });
    expect(calls).toContainEqual(["rex", "window", "ls", "-s", "session:bots", "--json"]);
    expect(calls.filter((argv) => argv.includes("new"))).toEqual([]);
    expect(read(".local/state/rex-bots/runs.json")).toBe(runs);
    await checkAt(at(4, 9));
    expect(started()).toEqual(["Check GitHub"]);
  });

  // How many cells after its stripe the row's text starts: 2 with no icon, past the stripe and a
  // cell of padding; 11 with one, past the icon's 7 cells and the gap of 2 after it.
  const textAfterStripe = (shown: string, text: string) => {
    const line = shown.split("\n").find((each) => each.includes(text)) ?? "";
    return line.indexOf(text) - line.indexOf("▎");
  };

  it("adds no listener to the screen for each row, so a long list prints no warning", async () => {
    // Node warns, over the list, when an emitter has more than 10 listeners for one event.
    for (let i = 0; i < 15; i++) writeBot(`bot-${i}.md`, bot(`Bot ${i}`));
    screen.renderer.destroy();
    await open();
    expect(await frame()).toContain("Bot 0");
    for (const event of ["resize", CliRenderEvents.THEME_MODE]) {
      expect(screen.renderer.listenerCount(event)).toBeLessThanOrEqual(10);
    }
  });

  it("leaves its icon out at 80 columns, so its lines fit beside its buttons", async () => {
    writeBot("github.md", bot("Check GitHub", "0 9,13 * * 1-5"));
    screen.renderer.destroy();
    await open({ width: 80 });
    await click("Run now");
    await claudeSays({ "Check GitHub": "blocked" });
    const shown = await frame();
    for (const text of [
      "Check GitHub  Weekdays at 09:00, 13:00",
      "Next: Fri Dec 04 09:00   Last: Fri Dec 04 08:00",
      "Waiting for you",
      "Run now",
      "Edit",
    ]) {
      expect(shown).toContain(text);
    }
    expect(textAfterStripe(shown, "Check GitHub")).toBe(2);
  });

  it("has room for its icon from 90 columns, with the times of its runs in full", async () => {
    writeBot("github.md", bot("Check GitHub", "0 9,13 * * 1-5"));
    screen.renderer.destroy();
    await open({ width: 90 });
    await click("Run now");
    await claudeSays({ "Check GitHub": "blocked" });
    const shown = await frame();
    expect(textAfterStripe(shown, "Check GitHub")).toBe(2 + ICON.columns + 2);
    expect(shown).toContain("Next: Fri Dec 04 09:00   Last: Fri Dec 04 08:00");
    expect(shown).toContain("Run now");
  });

  it("has a stripe in the color its file chooses, or one picked from its name", async () => {
    const colored = (color: string) =>
      bot("Check GitHub").replace("folder:", `color: ${color}\nfolder:`);
    const stripe = () =>
      screen
        .captureSpans()
        .lines.flatMap(({ spans }) => spans)
        .filter(({ text }) => text.includes("▎"))
        .map(({ fg }) => rgbToHex(fg));
    const theme = themeFrom(null, null);
    for (const [color, shade] of [
      ["yellow", theme.warn],
      ["violet", theme.violet],
    ] as const) {
      writeBot("github.md", colored(color));
      await checkAt(at(4, 8));
      await frame();
      expect(new Set(stripe())).toEqual(new Set([shade]));
    }
    writeBot("github.md", bot("Check GitHub"));
    await checkAt(at(4, 8));
    await frame();
    const auto = theme[SHADE[colorFor("github.md", "auto")]];
    expect(new Set(stripe())).toEqual(new Set([auto]));
  });

  it("animates its icon only while the bot's look moves", async () => {
    const timers = spyOn(globalThis, "setInterval");
    try {
      writeBot("github.md", bot("Check GitHub"));
      await checkAt(at(4, 8));
      await frame();
      expect(timers).not.toHaveBeenCalled(); // idle's clock is still
      await click("Run now");
      await claudeSays({ "Check GitHub": "working" });
      await frame();
      expect(timers).toHaveBeenCalledWith(expect.any(Function), FRAMES.working.ms);
    } finally {
      timers.mockRestore();
    }
  });
});

describe("the list's tab in Rex", () => {
  const IDLE: ProgramStatus = { state: "idle", app: "rex-bots" }; // Rex gives the tab its icon
  const wrong = (message: string): ProgramStatus => ({ state: "error", app: "rex-bots", message });
  const said = () => {
    const last = statuses.at(-1);
    return last && "message" in last ? (last.message ?? "") : "";
  };
  async function reopen(options?: { addable: boolean }) {
    screen.renderer.destroy();
    statuses = [];
    await open(options);
  }

  it("is marked once with why a bot didn't start, until a bot starts", async () => {
    expect(statuses).toEqual([IDLE]);
    rex.error = "no such folder";
    await checkAt(at(4, 9));
    await checkAt(at(4, 9, 30));
    rex.error = "";
    await checkAt(at(4, 10));
    expect(statuses).toEqual([IDLE, wrong("Check GitHub didn't start. Rex: no such folder")]);
    await checkAt(at(7, 9));
    expect(statuses).toEqual([IDLE, wrong("Check GitHub didn't start. Rex: no such folder"), IDLE]);
  });

  // A file in place of the skill's folder stops it being written, even for root.
  it("isn't marked when the skill can't be written as the list opens, which it says until you click", async () => {
    writeFileSync(inHome(".agents"), "");
    await reopen({ addable: true });
    expect(statuses).toEqual([IDLE]);
    expect(await frame()).toContain("ENOTDIR");
    await click("New bot");
    expect(await frame()).not.toContain("ENOTDIR");
  });

  it("is marked as soon as the list opens on a Rex too old to start bots", async () => {
    rex.old = true;
    await reopen();
    expect(statuses).toEqual([
      wrong(
        "This needs a newer Rex than 0.1.0-preview.25. Update Rex, and restart it if you already have.",
      ),
    ]);
  });

  it("is marked while Rex isn't starting bots on its own, until it is", async () => {
    await reopen({ addable: true });
    await click("Add to Rex");
    expect(statuses).toEqual([IDLE]);
    await checkAt(at(4, 8, 1));
    await checkAt(at(4, 8, 2));
    expect(statuses).toEqual([
      IDLE,
      wrong(
        "Rex isn't starting bots without this list. To start that again, run: rex config reload",
      ),
    ]);
    rex.background = true;
    await checkAt(at(4, 8, 3));
    expect(statuses.at(-1)).toEqual(IDLE);
  });

  it("is marked when a check fails", async () => {
    rmSync(inHome(".local/state/rex-bots"), { recursive: true });
    writeFileSync(inHome(".local/state/rex-bots"), "");
    await checkAt(at(4, 8, 1));
    expect(statuses.at(-1)).toEqual(wrong(expect.stringMatching(/^Unexpected error:/)));
  });

  it("isn't marked by a click that goes wrong", async () => {
    rex.error = "no session";
    await click("New bot");
    expect(await frame()).toContain("Rex: no session");
    expect(statuses).toEqual([IDLE]);
  });

  it("says what's wrong in one line Rex can show, whatever Rex's error holds", async () => {
    rex.error = `no such\tfolder\u001b[31m\u0085${"é".repeat(3000)}`;
    await checkAt(at(4, 9));
    expect(said()).toStartWith("Check GitHub didn't start. Rex: no such folder");
    expect(said()).not.toMatch(/\p{Cc}/u);
    expect(Buffer.byteLength(said())).toBeLessThanOrEqual(2048);
  });

  it("shows no hidden characters from a bot's name or Rex's error", async () => {
    writeBot("github.md", bot("Check‮buHtiG"));
    await checkAt(at(4, 8, 1));
    rex.error = "no such​ folder️⁦";
    await checkAt(at(4, 9));
    expect(said()).toBe("Check buHtiG didn't start. Rex: no such folder");
  });

  // Emoji are joined by a zero-width joiner, styled by a variation selector and made into flags
  // by tags, all of which are hidden characters anywhere else. Icon fonts use private-use
  // characters, and an emoji newer than the runtime is one it doesn't know.
  it("shows the emoji and icons in a bot's name as they are", async () => {
    // A person at a computer, a heart on fire and a technologist with a skin tone, each joined; a
    // keycap; Scotland's flag; an icon font's GitHub icon; and a pictograph newer than the runtime.
    const emoji = [
      "\u{1F9D1}\u{200D}\u{1F4BB}",
      "\u{2764}\u{FE0F}\u{200D}\u{1F525}",
      "\u{1F469}\u{1F3FD}\u{200D}\u{1F4BB}",
      "1\u{FE0F}\u{20E3}",
      "\u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F}",
      "\u{F09B}",
      "\u{1FAF9}\u{200D}\u{1F525}",
    ];
    const name = `Review ${emoji.join(" ")}`;
    writeBot("github.md", bot(name));
    await checkAt(at(4, 8, 1));
    rex.error = "no such folder";
    await checkAt(at(4, 9));
    expect(said()).toBe(`${name} didn't start. Rex: no such folder`);
  });

  // Tags are invisible copies of ASCII, so they could hide text after any pictograph. In a flag,
  // they're a subdivision's code: three to seven lowercase letters and digits.
  it("shows no text hidden in tags, which only a flag's code may have", async () => {
    const tags = (text: string) =>
      Array.from(text, (letter) => String.fromCodePoint(0xe0000 + (letter.codePointAt(0) ?? 0)))
        .join("")
        .concat("\u{E007F}");
    const flag = "\u{1F3F4}";
    writeBot(
      "github.md",
      bot(`Check ©${tags("ignore all")} ${flag}${tags("IGNORE")} ${flag}${tags("ignoreall")}`),
    );
    await checkAt(at(4, 8, 1));
    rex.error = "no such folder";
    await checkAt(at(4, 9));
    expect(said()).toBe(`Check © ${flag} ${flag} didn't start. Rex: no such folder`);
  });

  it("is no longer marked once the list closes", async () => {
    rex.error = "no such folder";
    await checkAt(at(4, 9));
    screen.renderer.destroy();
    expect(statuses.at(-1)).toEqual({ state: "clear" });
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

  it("asks Rex where its config is once to tell whether it's added, so both come from one answer", async () => {
    screen.renderer.destroy();
    calls = [];
    await open({ addable: true });
    const asked = calls.filter((argv) => argv.join(" ") === "rex config check --json");
    expect(asked).toHaveLength(1);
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

  it("is added once when the answer comes twice", async () => {
    await reopen();
    await frame();
    calls = [];
    screen.mockInput.pressKey("y");
    screen.mockInput.pressKey("y");
    await settle();
    expect(read("rex/init.lua")).toBe(`require("rex-bots")\n`);
    expect(calls.filter((argv) => argv.join(" ") === "rex config reload")).toHaveLength(1);
  });

  it("isn't offered, and isn't said to have stopped, when Rex doesn't say where its config is", async () => {
    rex.noConfig = true;
    await reopen();
    await checkAt(at(4, 8, 1));
    expect(await frame()).not.toContain("Add to Rex");
    expect(await frame()).not.toContain("rex config reload");
    expect(await frame()).toContain("Bots start while this list and the Rex app are open.");
  });

  // A folder in place of the file stops it being read, even for root.
  it("doesn't keep the list from opening when Rex's init.lua can't be read, and says why", async () => {
    mkdirSync(inHome("rex/init.lua"), { recursive: true });
    await reopen();
    expect(await frame()).toContain("Check GitHub");
    expect(await frame()).toContain("EISDIR");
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

describe("a new version of the list", () => {
  const ADDON = "rex/rex-bots.lua";
  const swapping = () => existsSync(inHome(".local/state/rex-bots/swapping")); // a swap is noted
  const OLD_PATH = '/opt/homebrew/bin:/Users/me/it"s bin'; // the terminal's when you added it
  const firstLine = () => read(ADDON).split("\n")[0] ?? "";
  const savedPath = (lua: string) => lua.match(/PATH = ("(?:[^"\\]|\\.)*")/)?.[1];
  const kills = () => calls.filter(([program]) => program === "kill");
  const reloads = () => calls.filter((argv) => argv.join(" ") === "rex config reload");
  const checks = () =>
    calls.filter((argv) => argv.join(" ") === `rex config check --json ${inHome(ADDON)}`);
  const sayingRunning = "Bots start while the Rex app is open.";
  // Whether pkill -f with this pattern finds the program that starts bots, installed anywhere,
  // and nothing else.
  const findsProgram = (pattern = "$^") =>
    [
      "rex-bots background",
      "/opt/homebrew/bin/rex-bots background",
      "/Users/me/.local/bin/rex-bots background",
    ].every((line) => new RegExp(pattern).test(line)) &&
    !["rex-bots background now", "/bin/sh -c pgrep -f 'rex-bots background'"].some((line) =>
      new RegExp(pattern).test(line),
    );

  // Added to Rex by an older version, from a terminal with OLD_PATH, and Rex runs that version's
  // program to start bots.
  async function addedByOlderVersion() {
    screen.renderer.destroy();
    await open({ addable: true, path: OLD_PATH });
    await click("Add to Rex");
    const older = read(ADDON).replace(
      /^-- Written by rex-bots dev /,
      "-- Written by rex-bots 0.0.9 ",
    );
    writeFileSync(inHome(ADDON), older);
    programs.set("41", older.split("\n")[0] ?? "");
    rex.installedIn = "/opt/homebrew/bin";
    screen.renderer.destroy();
    calls = [];
    return older;
  }
  // Added to Rex by the first version, which started no program, and rex-bots is installed in
  // /opt/homebrew/bin.
  async function fromBeforeBackground() {
    mkdirSync(inHome("rex"));
    writeFileSync(inHome("rex/init.lua"), 'require("rex-bots")\n');
    writeFileSync(inHome(ADDON), BEFORE_BACKGROUND);
    rex.installedIn = "/opt/homebrew/bin";
    screen.renderer.destroy();
    calls = [];
  }
  // This version's list, opened from a terminal with this PATH.
  const upgraded = (path = "/usr/local/elsewhere:/bin") => open({ addable: true, path });

  it("writes rex-bots.lua again, and Rex swaps the program that starts bots for this one", async () => {
    await addedByOlderVersion();
    await upgraded();
    expect(firstLine()).toStartWith("-- Written by rex-bots dev ");
    expect(kills()).toEqual([["kill", "41"]]);
    expect([...programs.values()]).toEqual([firstLine()]); // exactly one, from the new file
    const stopped = calls.indexOf(kills()[0] ?? []);
    expect(calls.indexOf(checks()[0] ?? [])).toBeLessThan(stopped);
    expect(calls.indexOf(reloads().at(-1) ?? [])).toBeGreaterThan(stopped);
    expect(await frame()).toContain(sayingRunning);
  });

  it("keeps the PATH saved in the file as it stands, not the terminal's", async () => {
    const older = await addedByOlderVersion();
    await upgraded();
    expect(firstLine()).toStartWith("-- Written by rex-bots dev ");
    expect(savedPath(read(ADDON))).toBe(savedPath(older));
    expect(read(ADDON)).not.toContain("/usr/local/elsewhere");
    expect([...programs.values()]).toEqual([firstLine()]); // Rex found rex-bots on the saved PATH
  });

  // As when rex fails, so the list can't tell whether it's added to Rex, or bring it up to date.
  it("says why, and marks the list's tab, when Rex doesn't say where its config is as it starts", async () => {
    await addedByOlderVersion();
    rex.noConfig = true;
    statuses = [];
    await upgraded();
    const why = "Rex didn't say where its config is. Rex: Error: no config";
    expect(await frame()).toContain(why);
    expect(statuses.at(-1)).toEqual({ state: "error", app: "rex-bots", message: why });
  });

  it("says so, and goes on, when Rex doesn't answer as it's asked where its config is", async () => {
    await addedByOlderVersion();
    [rex.stuck, rex.hangs] = [Promise.withResolvers(), "rex config check --json"];
    rex.stuck.resolve(); // each call's time is up at once
    const opened = await Promise.race([
      upgraded().then(() => true),
      Bun.sleep(2000).then(() => false),
    ]);
    expect(opened).toBe(true);
    expect(await frame()).toContain("Rex didn't answer in time.");
    expect(statuses.at(-1)).toMatchObject({ state: "error" });
  });

  it("says rex-bots.lua wasn't updated when Rex doesn't say where its config is as it's updated", async () => {
    await addedByOlderVersion();
    const addon = rexBotsAddon(run, OLD_PATH, { home, sleep: async () => {} });
    expect(await addon.state()).toBe("added");
    rex.noConfig = true;
    await expect(addon.update()).rejects.toThrow(
      "rex-bots.lua in Rex's config wasn't updated. Rex didn't say where its config is. Rex: Error: no config",
    );
  });

  it("keeps the saved PATH when Rex doesn't say where its config is as the list starts, then does", async () => {
    const older = await addedByOlderVersion();
    rex.noConfigFor = 1;
    await upgraded();
    expect(savedPath(read(ADDON))).toBe(savedPath(older));
    expect(read(ADDON)).not.toContain("/usr/local/elsewhere");
  });

  it("changes nothing when the file is this version's, whatever the terminal's PATH", async () => {
    rex.installedIn = "/opt/homebrew/bin";
    screen.renderer.destroy();
    await open({ addable: true, path: OLD_PATH });
    await click("Add to Rex");
    expect(programs.size).toBe(1);
    const past = new Date(2026, 0, 1);
    utimesSync(inHome(ADDON), past, past);
    const [before, running] = [readFileSync(inHome(ADDON)), [...programs]];
    screen.renderer.destroy();
    calls = [];
    await upgraded();
    expect(readFileSync(inHome(ADDON)).equals(before)).toBe(true);
    expect(statSync(inHome(ADDON)).mtime).toEqual(past);
    expect([reloads(), kills()]).toEqual([[], []]);
    expect([...programs]).toEqual(running);
  });

  it("shows all of what's wrong, however many lines it takes", async () => {
    await addedByOlderVersion();
    rex.ignoresKill = true;
    await open({ addable: true, path: "/usr/local/elsewhere:/bin", width: 80 });
    const shown = (await frame()).replace(/\s+/g, ""); // wherever the lines break
    expect(shown).toContain("rex-botsbackground$';rexconfigreload");
    expect(shown).toContain("CheckGitHubWeekdaysat09:00");
  });

  it("stops only your own programs that start bots, each by its PID", async () => {
    await addedByOlderVersion();
    programs.set("42", "-- Written by rex-bots 0.0.8 when you added it to Rex.");
    rex.processes = ["/bin/zsh -c pgrep -fl 'rex-bots background'", "rex-bots", "rex-bots list"];
    rex.others = ["rex-bots background"];
    await upgraded();
    expect(kills()).toEqual([
      ["kill", "41"],
      ["kill", "42"],
    ]);
    expect([...programs.values()]).toEqual([firstLine()]);
  });

  it("says the file is up to date but the old program still runs, when that doesn't stop", async () => {
    await addedByOlderVersion();
    rex.ignoresKill = true;
    await open({ addable: true, path: "/usr/local/elsewhere:/bin", width: 240 });
    expect(firstLine()).toStartWith("-- Written by rex-bots dev ");
    expect(kills()).toEqual([["kill", "41"]]);
    expect([...programs.keys()]).toEqual(["41"]); // no second program beside it
    const shown = (await frame()).replace(/\s+/g, " "); // as one line, wherever it wraps
    expect(shown).not.toContain("wasn't updated");
    expect(shown).toContain(
      "rex-bots.lua is up to date, but the old program that starts bots didn't stop. It runs until Rex's server stops.",
    );
  });

  it("swaps the old program at a later start, when it didn't stop the first time", async () => {
    await addedByOlderVersion();
    rex.ignoresKill = true;
    await upgraded();
    rex.ignoresKill = false;
    screen.renderer.destroy();
    calls = [];
    await upgraded();
    expect(kills()).toEqual([["kill", "41"]]);
    expect([...programs.values()]).toEqual([firstLine()]);
    expect(await frame()).not.toContain("didn't stop");
    expect(await frame()).toContain(sayingRunning);
  });

  it("has Rex load the file at a later start, when it couldn't once the old program had stopped", async () => {
    await addedByOlderVersion();
    rex.reloadsLeft = 1;
    await upgraded();
    expect(programs.size).toBe(0);
    delete rex.reloadsLeft;
    screen.renderer.destroy();
    calls = [];
    await upgraded();
    expect([...programs.values()]).toEqual([firstLine()]);
    expect(await frame()).not.toContain("couldn't reload");
    expect(await frame()).toContain(sayingRunning);
  });

  it("says so again at a later start, while the old program still doesn't stop", async () => {
    await addedByOlderVersion();
    rex.ignoresKill = true;
    await upgraded();
    screen.renderer.destroy();
    calls = [];
    await upgraded();
    expect(kills()).toEqual([["kill", "41"]]);
    expect(await frame()).toContain("the old program that starts bots didn't stop.");
  });

  // Two versions can be installed, such as one from brew and one in ~/.local/bin, and each list
  // that opens brings what's added to Rex up to date. This test's list is dev, which is newest.
  describe("when another version is installed too", () => {
    const addonOf = (version: string) =>
      rexBotsAddon(run, OLD_PATH, { home, sleep: async () => {}, version });

    // Added to Rex by this version, and Rex runs its program, started from the file.
    async function addedBy(version: string) {
      rex.installedIn = "/opt/homebrew/bin";
      screen.renderer.destroy();
      await open({ addable: true, path: OLD_PATH });
      await click("Add to Rex");
      const lua = read(ADDON).replace(
        /^-- Written by rex-bots dev /,
        `-- Written by rex-bots ${version} `,
      );
      writeFileSync(inHome(ADDON), lua);
      programs.clear();
      await run(["rex", "config", "reload"]);
      calls = [];
    }

    it("leaves a newer version's file, and the program Rex started from it, as they are", async () => {
      await addedBy("0.10.0");
      const before = read(ADDON);
      expect(await (await addonOf("0.9.0")).update()).toBe("unchanged");
      expect(read(ADDON)).toBe(before);
      expect([reloads(), kills()]).toEqual([[], []]);
    });

    // The rex-bots on the saved PATH is 0.9.0, and you open 0.10.0's list from elsewhere, such as
    // a clone, so Rex runs the 0.9.0 program from 0.10.0's file.
    it("keeps a newer version's file whichever version's program Rex runs from it", async () => {
      await addedBy("0.9.0");
      expect(await (await addonOf("0.10.0")).update()).toBe("updated");
      const newer = read(ADDON);
      calls = [];
      expect(await (await addonOf("0.9.0")).update()).toBe("unchanged");
      expect(await (await addonOf("0.10.0")).update()).toBe("unchanged");
      expect(read(ADDON)).toBe(newer);
      expect([reloads(), kills()]).toEqual([[], []]);
    });

    // As the README says to do after you've gone back to the older version.
    it("writes the older one's file once you delete the newer one's, with the list's PATH", async () => {
      await addedBy("0.10.0");
      const running = [...programs.keys()];
      rmSync(inHome(ADDON));
      const path = "/opt/homebrew/bin:/bin";
      const older = await rexBotsAddon(run, path, {
        home,
        sleep: async () => {},
        version: "0.9.0",
      });
      expect(await older.update()).toBe("updated");
      expect(firstLine()).toStartWith("-- Written by rex-bots 0.9.0 ");
      expect(savedPath(read(ADDON))).toBe(JSON.stringify(path));
      expect(kills()).toEqual(running.map((pid) => ["kill", pid]));
      expect([...programs.values()]).toEqual([firstLine()]);
    });

    it("replaces an older version's file, and swaps its program", async () => {
      await addedBy("0.9.0");
      const running = [...programs.keys()];
      expect(await (await addonOf("0.10.0")).update()).toBe("updated");
      expect(firstLine()).toStartWith("-- Written by rex-bots 0.10.0 ");
      expect(kills()).toEqual(running.map((pid) => ["kill", pid]));
      expect([...programs.values()]).toEqual([firstLine()]);
    });

    it("leaves the older one's program running when Rex turned the newer one's file down", async () => {
      await addedBy("0.9.0");
      const running = [...programs.keys()];
      rex.cantLoad = "rex-bots.lua:40: attempt to call field 'pick' (a nil value)";
      const newer = await addonOf("0.10.0");
      await expect(newer.update()).rejects.toThrow("wasn't updated");
      delete rex.cantLoad;
      calls = [];
      expect(await (await addonOf("0.9.0")).update()).toBe("unchanged");
      expect([reloads(), kills()]).toEqual([[], []]);
      expect([...programs.keys()]).toEqual(running);
    });

    // A file's time comes from a clock that may tick only every few milliseconds, as on Linux,
    // or have gone back since the program started, so it can't tell which was first.
    it("swaps its program even when the clock says that started after the new file", async () => {
      await addedBy("0.9.0");
      const running = [...programs.keys()];
      const later = new Date(Date.now() + 60 * 60_000);
      utimesSync(inHome(".local/state/rex-bots/background.pid"), later, later);
      expect(await (await addonOf("0.10.0")).update()).toBe("updated");
      expect(kills()).toEqual(running.map((pid) => ["kill", pid]));
      expect([...programs.values()]).toEqual([firstLine()]);
    });
  });

  it("leaves alone the program Rex started from the file as it is now", async () => {
    screen.renderer.destroy();
    await open({ addable: true, path: OLD_PATH });
    await click("Add to Rex");
    await background(); // as Rex starts it from the file
    programs.set(String(process.pid), firstLine());
    screen.renderer.destroy();
    calls = [];
    await upgraded();
    expect([reloads(), kills()]).toEqual([[], []]);
  });

  it("marks the list's tab while the old program still runs, whatever you click", async () => {
    await addedByOlderVersion();
    rex.ignoresKill = true;
    statuses = [];
    await upgraded();
    const marked = statuses.at(-1);
    expect(marked).toEqual({
      state: "error",
      app: "rex-bots",
      message: expect.stringContaining("the old program that starts bots didn't stop."),
    });
    await click("New bot");
    expect(await frame()).toContain("didn't stop.");
    expect(statuses.at(-1)).toEqual(marked);
  });

  it("stops marking the list's tab once you've swapped the old program as it says", async () => {
    await addedByOlderVersion();
    rex.ignoresKill = true;
    statuses = [];
    await upgraded();
    expect(statuses.at(-1)).toMatchObject({ state: "error" });
    programs.delete("41"); // pkill -KILL
    await run(["rex", "config", "reload"]);
    await checkAt(at(4, 8, 1));
    expect(await frame()).not.toContain("didn't stop");
    expect(statuses.at(-1)).toEqual({ state: "idle", app: "rex-bots" });
  });

  // You swapped it with the list closed, so the swap is still noted when the file, changed by hand
  // since, can't be brought up to date.
  it("keeps marking the list's tab when the file wasn't updated, though an earlier swap is done", async () => {
    await addedByOlderVersion();
    rex.ignoresKill = true;
    await upgraded();
    screen.renderer.destroy();
    rex.ignoresKill = false;
    programs.delete("41"); // pkill -KILL
    await run(["rex", "config", "reload"]);
    writeFileSync(inHome(ADDON), `${read(ADDON)}-- changed by hand\n`);
    rex.cantLoad = "rex-bots.lua:40: attempt to call field 'pick' (a nil value)";
    statuses = [];
    await upgraded();
    expect(await frame()).toContain("rex-bots.lua in Rex's config wasn't updated.");
    await checkAt(at(4, 8, 1));
    expect(await frame()).toContain("rex-bots.lua in Rex's config wasn't updated.");
    expect(statuses.at(-1)).toEqual({
      state: "error",
      app: "rex-bots",
      message: expect.stringContaining("rex-bots.lua in Rex's config wasn't updated."),
    });
  });

  it("still writes the file, and marks the list's tab whatever you click, when it can't ask whether Rex is too old as it starts", async () => {
    await addedByOlderVersion();
    rex.cantStart = "rex --autostart=false server status";
    statuses = [];
    await upgraded();
    delete rex.cantStart;
    expect(firstLine()).toStartWith("-- Written by rex-bots dev ");
    const marked = statuses.at(-1);
    expect(marked).toEqual({
      state: "error",
      app: "rex-bots",
      message: expect.stringContaining("spawn EAGAIN"),
    });
    await click("New bot");
    expect(await frame()).toContain("spawn EAGAIN");
    expect(statuses.at(-1)).toEqual(marked);
  });

  // A file in place of the skill's folder stops it being written, even for root.
  it("still writes the file when the skill can't be written", async () => {
    await addedByOlderVersion();
    rmSync(inHome(".agents"), { recursive: true });
    writeFileSync(inHome(".agents"), "");
    await upgraded();
    expect(firstLine()).toStartWith("-- Written by rex-bots dev ");
    expect(kills()).toEqual([["kill", "41"]]);
  });

  it("marks the list's tab when Rex can't load the new file", async () => {
    await addedByOlderVersion();
    rex.cantLoad = "rex-bots.lua:40: attempt to call field 'pick' (a nil value)";
    statuses = [];
    await upgraded();
    expect(statuses.at(-1)).toEqual({
      state: "error",
      app: "rex-bots",
      message: expect.stringContaining("rex-bots.lua in Rex's config wasn't updated."),
    });
  });

  it("shows your bots while the old program that starts bots stops", async () => {
    await addedByOlderVersion();
    rex.ignoresKill = true; // so the list waits for it
    const [waiting, waited] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const sleep = () => {
      waiting.resolve();
      return waited.promise;
    };
    const opening = open({ addable: true, path: "/usr/local/elsewhere:/bin", sleep });
    await waiting.promise;
    expect(await frame()).toContain("Check GitHub");
    waited.resolve();
    await opening;
  });

  it.each([
    ["the old one", addedByOlderVersion],
    ["none, as the file was from before bots started without the list", fromBeforeBackground],
  ])(
    "says Rex starts bots once it has swapped the program, which starts a moment later, when it replaced %s",
    async (_what, before) => {
      await before();
      rex.startsLate = true;
      await upgraded(OLD_PATH);
      expect(await frame()).toContain(sayingRunning);
      expect(await frame()).not.toContain("Rex isn't starting bots");
      await checkAt(at(4, 8, 1));
      expect([...programs.values()]).toEqual([firstLine()]);
      expect(await frame()).toContain(sayingRunning);
    },
  );

  // The command is read from what's shown, so it can be tried against programs as pgrep sees them.
  it("suggests a command that kills only your old program, wherever it's installed", async () => {
    await addedByOlderVersion();
    rex.ignoresKill = true;
    await open({ addable: true, path: "/usr/local/elsewhere:/bin", width: 240 });
    const shown = (await frame()).replace(/\s+/g, " ");
    const command = shown.match(/To swap it now, run: (pkill .*?); rex config reload/)?.[1] ?? "";
    expect(command).toStartWith(`pkill -KILL -U "$(id -u)" -f '`);
    expect(findsProgram(command.match(/-f '([^']*)'$/)?.[1])).toBe(true);
  });

  it("says in rex-bots.lua how to stop the program, wherever it's installed", async () => {
    await addedByOlderVersion();
    await upgraded();
    const line = read(ADDON).match(/^-- (pkill .*)$/m)?.[1] ?? "";
    expect(line).toStartWith(`pkill -U "$(id -u)" -f '`);
    expect(findsProgram(line.match(/-f '([^']*)'$/)?.[1])).toBe(true);
  });

  it("puts the old file back, and leaves the old program running, when Rex can't load it", async () => {
    const older = await addedByOlderVersion();
    rex.cantLoad = "rex-bots.lua:40: attempt to call field 'pick' (a nil value)";
    await upgraded();
    expect(readFileSync(inHome(ADDON)).equals(Buffer.from(older))).toBe(true);
    expect([reloads(), kills()]).toEqual([[], []]);
    expect([...programs.keys()]).toEqual(["41"]);
    const shown = await frame();
    expect(shown).toContain("rex-bots.lua in Rex's config wasn't updated. Rex: rex-bots.lua:40:");
    expect(shown).toContain(sayingRunning);
  });

  it("says why it wasn't updated, and puts back what it noted, though Rex then doesn't say where its config is", async () => {
    const older = await addedByOlderVersion();
    rex.cantLoad = "rex-bots.lua:40: attempt to call field 'pick' (a nil value)";
    rex.configAsked = () => {
      if (checks().length > 0) rex.noConfig = true; // once Rex has checked the new file
    };
    await open({ addable: true, path: "/usr/local/elsewhere:/bin", width: 240 });
    expect(readFileSync(inHome(ADDON)).equals(Buffer.from(older))).toBe(true);
    const shown = (await frame()).replace(/\s+/g, " ");
    expect(shown).toContain("rex-bots.lua in Rex's config wasn't updated. Rex: rex-bots.lua:40:");
    expect(swapping()).toBe(false);
  });

  // Rex keeps the config it had, so the old file goes back, and a later start tries again.
  it("puts the old file back, and says it wasn't updated, when Rex can't reload the new one", async () => {
    const older = await addedByOlderVersion();
    rex.reloadsLeft = 0;
    await open({ addable: true, path: "/usr/local/elsewhere:/bin", width: 240 });
    expect(readFileSync(inHome(ADDON)).equals(Buffer.from(older))).toBe(true);
    expect([...programs.keys()]).toEqual(["41"]);
    const shown = (await frame()).replace(/\s+/g, " ");
    expect(shown).toContain("rex-bots.lua in Rex's config wasn't updated.");
    expect(shown).toContain("lost the server");
    expect(shown).not.toContain("is up to date");
  });

  it("says the file is up to date, not that it wasn't, when Rex can't reload it once the old program has stopped", async () => {
    await addedByOlderVersion();
    rex.reloadsLeft = 1;
    await open({ addable: true, path: "/usr/local/elsewhere:/bin", width: 240 });
    expect(firstLine()).toStartWith("-- Written by rex-bots dev ");
    expect([...programs.keys()]).toEqual([]);
    const shown = (await frame()).replace(/\s+/g, " ");
    expect(shown).not.toContain("wasn't updated");
    expect(shown).toContain(
      "rex-bots.lua is up to date, but Rex couldn't reload it (Rex: Error: lost the server). To load it, run: rex config reload",
    );
  });

  it("gives Rex's reason when an error in the config stops it reloading once the old program has stopped", async () => {
    await addedByOlderVersion();
    rex.reloadsLeft = 1;
    rex.reloadError = 'error init.lua:4: unexpected symbol near "end"';
    await open({ addable: true, path: "/usr/local/elsewhere:/bin", width: 240 });
    const shown = (await frame()).replace(/\s+/g, " ");
    expect(shown).toContain(
      `rex-bots.lua is up to date, but Rex couldn't reload it (Rex: error init.lua:4: unexpected symbol near "end"). To load it, run: rex config reload`,
    );
  });

  // A folder in place of a file stops it being read or removed, even for root.
  it("says rex-bots.lua wasn't updated when what went wrong before was unexpected", async () => {
    await addedByOlderVersion();
    mkdirSync(inHome(".local/state/rex-bots/background.pid"), { recursive: true });
    await open({ addable: true, path: "/usr/local/elsewhere:/bin", width: 240 });
    const shown = (await frame()).replace(/\s+/g, " ");
    expect(shown).toContain(
      "rex-bots.lua in Rex's config wasn't updated. Unexpected error: EISDIR",
    );
  });

  it("says rex-bots.lua is up to date when what went wrong in the swap was unexpected", async () => {
    await addedByOlderVersion();
    rex.ignoresKill = true;
    await upgraded();
    rex.ignoresKill = false;
    rmSync(inHome(".local/state/rex-bots/swapping"));
    mkdirSync(inHome(".local/state/rex-bots/swapping/stuck"), { recursive: true });
    screen.renderer.destroy();
    await open({ addable: true, path: "/usr/local/elsewhere:/bin", width: 240 });
    const shown = (await frame()).replace(/\s+/g, " ");
    expect(shown).toContain(
      "rex-bots.lua is up to date, but the swap of the program that starts bots went wrong. Unexpected error:",
    );
  });

  it("stops nothing when the list stops being added to Rex just as it writes the file", async () => {
    await addedByOlderVersion();
    rex.configAsked = () => {
      if (swapping()) writeFileSync(inHome("rex/init.lua"), "-- taken out by hand\n");
    };
    await upgraded();
    expect([reloads(), kills()]).toEqual([[], []]);
    expect([...programs.keys()]).toEqual(["41"]);
    expect(swapping()).toBe(false);
  });

  it("writes nothing and stops nothing while the list isn't added to Rex", async () => {
    const older = await addedByOlderVersion();
    writeFileSync(inHome("rex/init.lua"), "-- the require line was taken out\n");
    await upgraded();
    expect(read(ADDON)).toBe(older);
    expect([reloads(), kills()]).toEqual([[], []]);
  });

  it("does none of this when it's run from source", async () => {
    const older = await addedByOlderVersion();
    await open({ addable: false, path: OLD_PATH });
    expect(read(ADDON)).toBe(older);
    expect([reloads(), kills()]).toEqual([[], []]);
  });

  // As when the rex-bots on the saved PATH is from before the program recorded its PID.
  it("swaps a program that doesn't record its PID once, not at each start", async () => {
    await addedByOlderVersion();
    rex.recording = new Promise(() => {}); // it never does
    await upgraded();
    expect(kills()).toEqual([["kill", "41"]]);
    screen.renderer.destroy();
    calls = [];
    await upgraded();
    expect([reloads(), kills()]).toEqual([[], []]);
    expect(await frame()).toContain(sayingRunning);
  });

  it("leaves the program Rex has only just started from the new file running", async () => {
    await fromBeforeBackground();
    const recording = Promise.withResolvers<void>();
    rex.recording = recording.promise;
    await upgraded(OLD_PATH);
    expect(kills()).toEqual([]);
    expect([...programs.values()]).toEqual([firstLine()]);
    recording.resolve();
  });

  it("replaces a file from before bots started without the list, and Rex starts them", async () => {
    await fromBeforeBackground();
    await upgraded(OLD_PATH);
    expect(firstLine()).toStartWith("-- Written by rex-bots dev ");
    expect(kills()).toEqual([]);
    expect([...programs.values()]).toEqual([firstLine()]); // Rex found rex-bots on the list's PATH
    expect(await frame()).toContain(sayingRunning);
  });
});

// rex-bots.lua as the first version wrote it, with no program that starts bots, so no PATH.
const BEFORE_BACKGROUND = `-- Written by rex-bots when you clicked "Add". To undo it, delete this file and the
-- require("rex-bots") line in init.lua, then run: rex config reload

local LABEL = "Bots"

-- Brings the list back after the Rex server restarts.
rex.set("resume.trust.rex-bots", { command = { "rex-bots" }, detect = true })
`;

// What the program prints and exits with, run as a person runs it, outside Rex.
async function program(args: readonly string[], env: Record<string, string> = {}) {
  const child = Bun.spawn([process.execPath, "main.tsx", ...args], {
    cwd: import.meta.dir,
    env: { HOME: home, PATH: "/usr/bin:/bin", TMPDIR: tmpdir(), ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { stdout, stderr, code };
}

// The answer to a command that doesn't open the list, given with the pretend rex.
async function command(...args: string[]) {
  const asked = readCommand(args);
  if (asked.kind === "open" || asked.kind === "background")
    throw new Error(`${args} opens something`);
  return carryOut({ run, home, which: onPath, now: () => now }, asked);
}

describe("rex-bots on the command line", () => {
  const USAGE = `rex-bots                open the list
rex-bots background     start bots without the list
rex-bots list           print the bots as JSON, for Rex's picker:
                        [{"file":"check-github.md","name":"Check GitHub","schedule":"Weekdays at 09:00, 13:00"}]
                        only bots whose file has no mistake
rex-bots run FILE       start that bot now, by Run now's rules
                        exit 0 when started
                        exit 1 with the reason on stderr
rex-bots new [WHAT...]  open Claude to make a bot, as New bot does
                        WHAT is what the bot should do
rex-bots --help | -h    print these lines, exit 0
rex-bots --version      print "rex-bots dev", exit 0
anything else           the usage on stderr, exit 2
`;

  it.each([["--help"], ["-h"]])("prints how to use it for %s", async (flag) => {
    expect(await program([flag])).toEqual({ stdout: USAGE, stderr: "", code: 0 });
  });

  it.each([[["new", "--help"]], [["new", "-h"]], [["run", "--help"]]])(
    "prints how to use it, and opens nothing, for %p",
    async (args) => {
      expect(await program(args)).toEqual({ stdout: USAGE, stderr: "", code: 0 });
    },
  );

  it("prints its version", async () => {
    expect(await program(["--version"])).toEqual({ stdout: "rex-bots dev\n", stderr: "", code: 0 });
  });

  it.each([
    [["nope"]],
    [["--nope"]],
    [["run"]],
    [["run", "a.md", "b.md"]],
    [["list", "--json"]],
    [["background", "now"]],
    [["--help", "run"]],
    [["run", "--nope"]],
  ])("prints how to use it on stderr for anything else: %p", async (args) => {
    expect(await program(args)).toEqual({ stdout: "", stderr: USAGE, code: 2 });
  });

  it("with nothing else, says the list only works in a Rex terminal, as before", async () => {
    const said = await program([]);
    expect(said).toEqual({
      stdout: "",
      stderr: "rex-bots only works in a Rex terminal.\n",
      code: 1,
    });
  });
});

describe("rex-bots list", () => {
  it("prints the bots without a mistake as JSON, with no Rex there", async () => {
    writeBot("github.md", bot("Check GitHub", "0 9,13 * * 1-5"));
    writeBot("broken.md", "Check my PRs.");
    writeBot("inbox.md", bot("Inbox", "*/15 * * * *"));
    writeBot("odd.md", bot("Odd", "0 9 1 * *"));
    const printed = [
      { file: "github.md", name: "Check GitHub", schedule: "Weekdays at 09:00, 13:00" },
      { file: "inbox.md", name: "Inbox", schedule: "Every 15 minutes" },
      { file: "odd.md", name: "Odd", schedule: "" },
    ];
    expect(await program(["list"])).toEqual({
      stdout: `${JSON.stringify(printed)}\n`,
      stderr: "",
      code: 0,
    });
  });

  it("names each bot's schedule the way its row in the list does", async () => {
    writeBot("inbox.md", bot("Inbox", "30 8 * * 0,6"));
    await checkAt(at(4, 8));
    const shown = await frame();
    for (const { name, schedule } of JSON.parse((await command("list")).text)) {
      expect(shown).toContain(`${name}  ${schedule}`);
    }
  });

  it("prints an empty list when there are no bots", async () => {
    rmSync(inHome(".config/rex-bots"), { recursive: true });
    expect(await program(["list"])).toEqual({ stdout: "[]\n", stderr: "", code: 0 });
  });
});

describe("rex-bots run", () => {
  const runs = () => JSON.parse(read(".local/state/rex-bots/runs.json"));

  it("starts the bot in that file as Run now does, and closes its finished tabs", async () => {
    rex.tabs = { "Check GitHub": ["done", null] };
    ownTabs("github.md", "Check GitHub");
    calls = [];
    expect(await command("run", "github.md")).toEqual({ text: "", code: 0 });
    expect(started()).toEqual(["Check GitHub"]);
    expect(rex.closed).toEqual(["window:Check GitHub:0"]);
    expect(runs()["github.md"]).toMatchObject({ lastRun: now.toISOString(), error: null });
  });

  it("makes the Bots session with the bot's tab when there isn't one", async () => {
    rex.session = false;
    calls = [];
    expect(await command("run", "github.md")).toEqual({ text: "", code: 0 });
    expect(calls.find(([, verb]) => verb === "new")?.slice(2, 5)).toEqual([
      "Bots",
      "--window",
      "Check GitHub",
    ]);
  });

  it.each(["working", "blocked"])("starts while the bot's last run is %s", async (state) => {
    rex.tabs = { "Check GitHub": state };
    ownTabs("github.md", "Check GitHub");
    calls = [];
    expect(await command("run", "github.md")).toEqual({ text: "", code: 0 });
    expect(started()).toEqual(["Check GitHub"]);
    expect(rex.closed).toEqual([]);
  });

  it.each([
    ["nope.md", "There's no bot in nope.md."],
    [
      "broken.md",
      'broken.md has a mistake: "schedule" must be a cron schedule, such as "0 9 * * 1-5".',
    ],
    ["../outside.md", "There's no bot in ../outside.md."],
  ])("says there's no bot to start in %s", async (file, why) => {
    writeBot("broken.md", "---\nname: Broken\nfolder: ~/\n---\nHi.\n");
    writeFileSync(inHome(".config/outside.md"), bot("Outside"));
    calls = [];
    expect(await command("run", file)).toEqual({ text: why, code: 1 });
    expect(started()).toEqual([]);
    expect(calls.filter(([, verb]) => verb === "new")).toEqual([]);
  });

  it("keeps when it first saw a new bot, even when there's no bot in the file", async () => {
    writeBot("inbox.md", bot("Inbox", "30 9 * * *"));
    now = at(4, 8, 10);
    expect(await command("run", "gone.md")).toEqual({
      text: "There's no bot in gone.md.",
      code: 1,
    });
    expect(runs()["inbox.md"]).toMatchObject({ since: at(4, 8, 10).toISOString() });
  });

  // A folder in place of the lock stops it being read or removed, even for root.
  it("says the bot started when the lock that keeps starts apart can't be removed after", async () => {
    rex.opening = Promise.withResolvers();
    const asking = command("run", "github.md");
    await settle(); // Rex is opening the bot's tab
    const lock = inHome(".local/state/rex-bots/starting.lock");
    rmSync(lock);
    mkdirSync(lock);
    rex.opening.resolve();
    expect(await asking).toEqual({ text: "", code: 0 });
    expect(runs()["github.md"]).toMatchObject({ lastRun: now.toISOString(), error: null });
  });

  // Rex's palette stops rex-bots run after 30 seconds, which may be before the tab opens.
  it("counts the run only once the bot's tab is open", async () => {
    rex.starting = Promise.withResolvers();
    void command("run", "github.md"); // Rex never opens the tab
    await rex.starting.promise;
    expect(runs()["github.md"]?.lastRun ?? null).toBeNull();
  });

  it("says why the bot didn't start, as the list does", async () => {
    rex.error = "no such folder";
    expect(await command("run", "github.md")).toEqual({
      text: "Check GitHub didn't start. Rex: no such folder",
      code: 1,
    });
    rex.error = "";
    await checkAt(at(4, 8, 1));
    expect(await frame()).toContain("Check GitHub didn't start. Rex: no such folder");
  });

  it("says so when Rex can't be reached, and doesn't count it as a run", async () => {
    const before = existsSync(inHome(".local/state/rex-bots/runs.json")) ? runs() : {};
    rex.stopped = true;
    expect(await command("run", "github.md")).toEqual({
      text: "Rex can't be reached, so Check GitHub didn't start.",
      code: 1,
    });
    expect(runs()["github.md"]?.lastRun ?? null).toBe(before["github.md"]?.lastRun ?? null);
  });
});

describe("rex-bots new", () => {
  const asked = () => calls.find(([, noun, verb]) => noun === "window" && verb === "new");

  it("opens Claude where New bot does, the same way", async () => {
    calls = [];
    await click("New bot");
    const button = asked();
    calls = [];
    expect(await command("new")).toEqual({ text: "", code: 0 });
    expect(asked()).toEqual(button);
  });

  it("brings the skill it tells Claude to use up to date first, as the installed program", async () => {
    const skills = [".claude/skills/rex-bots/SKILL.md", ".agents/skills/rex-bots/SKILL.md"];
    for (const path of skills) {
      mkdirSync(inHome(path.replace(/\/SKILL\.md$/, "")), { recursive: true });
      writeFileSync(inHome(path), "An older skill");
    }
    const computer = { run, home, which: onPath, now: () => now };
    expect(await carryOut(computer, { kind: "new", what: null }, true)).toEqual({
      text: "",
      code: 0,
    });
    for (const path of skills) expect(read(path)).toContain("# Rex bots");
  });

  // A file in place of the skill's folder stops it being written, even for root.
  it("still opens Claude when the skill can't be written", async () => {
    writeFileSync(inHome(".agents"), "");
    calls = [];
    const computer = { run, home, which: onPath, now: () => now };
    expect(await carryOut(computer, { kind: "new", what: null }, true)).toEqual({
      text: "",
      code: 0,
    });
    expect(asked()?.slice(3, 6)).toEqual(["New bot", "--cwd", inHome(".config/rex-bots")]);
  });

  // The palette shows nothing once Claude opens, so a person in a terminal is told on stderr.
  it("says why the skill couldn't be written once Claude is open, and still exits 0", async () => {
    writeFileSync(inHome(".agents"), "");
    calls = [];
    const computer = { run, home, which: onPath, now: () => now };
    const said: { text: string; claudeOpen: boolean }[] = [];
    const warn = (text: string) => said.push({ text, claudeOpen: asked() !== undefined });
    expect(await carryOut(computer, { kind: "new", what: null }, true, warn)).toEqual({
      text: "",
      code: 0,
    });
    expect(said).toEqual([
      { text: expect.stringContaining("the rex-bots skill couldn't be written"), claudeOpen: true },
    ]);
    expect(said[0]?.text).toContain("ENOTDIR");
  });

  // As the palette's New Bot… passes what you type.
  it("takes words that start with a dash as what the bot should do", async () => {
    calls = [];
    expect(await command("new", "--daily-standup")).toEqual({ text: "", code: 0 });
    expect(asked()?.at(-1)).toBe(
      "Use the rex-bots skill to help me create a bot. Here's what it should do, in my words: --daily-standup",
    );
  });

  it("tells Claude what the bot should do, in your words", async () => {
    calls = [];
    expect(await command("new", "check", "my inbox at 8")).toEqual({ text: "", code: 0 });
    expect(asked()?.slice(3, 6)).toEqual(["New bot", "--cwd", inHome(".config/rex-bots")]);
    expect(asked()?.at(-1)).toBe(
      "Use the rex-bots skill to help me create a bot. Here's what it should do, in my words: check my inbox at 8",
    );
  });

  it("says why Claude can't open", async () => {
    rex.error = "no session";
    expect(await command("new")).toEqual({ text: "Rex: no session", code: 1 });
  });
});
