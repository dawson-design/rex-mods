// Runs the whole list with a pretend gh, git and rex, and uses it through the mouse and keyboard.

import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import {
  chmodSync,
  closeSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { CliRenderEvents, rgbToHex, type TerminalColors } from "@opentui/core";
import { createTestRenderer } from "@opentui/core/testing";
import { giveUpAfter, type Run, TIMED_OUT } from "../shared/program.ts";
import type { Follow } from "../shared/rex/command.ts";
import { FRAMES } from "../shared/screen/signals/SignalIcon.tsx";
import { pickColor, SHADE } from "../shared/screen/stripe.ts";
import { type Theme, themeFrom } from "../shared/screen/theme.ts";
import { marksFile } from "./pulls/marks.ts";
import { Instant } from "./pulls/pull.ts";
import type { Report } from "./rex/news.ts";
import ADDON from "./rex/rex-prs.lua" with { type: "text" };
import { settingsFile } from "./settings.ts";
import SKILL from "./skill/SKILL.md" with { type: "text" };
import { start } from "./start.tsx";

const HOST = "ghe.example.com";
const minutesAgo = (n: number) =>
  Instant.parse(new Date(Date.now() - n * 60_000).toISOString().replace(/\.\d+Z$/, "Z"));

const pr = (repo: string, number: number, title: string, overrides = {}) => ({
  number,
  title,
  url: `https://${HOST}/acme/${repo}/pull/${number}`,
  updatedAt: minutesAgo(number),
  repository: { nameWithOwner: `acme/${repo}` },
  author: { login: "sam" },
  labels: { nodes: [] },
  isDraft: false,
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  reviewDecision: "REVIEW_REQUIRED",
  reviewRequests: { nodes: [] },
  latestReviews: { nodes: [] },
  comments: { nodes: [] },
  commits: { nodes: [] },
  ...overrides,
});
const openedPr = (...args: Parameters<typeof pr>) => ({
  ...pr(...args),
  mergeable: undefined,
  mergeStateStatus: undefined,
  reviewDecision: undefined,
});
const CHANGES = {
  nodes: [{ state: "CHANGES_REQUESTED", submittedAt: minutesAgo(5), author: { login: "maya" } }],
};

type PullFixture = ReturnType<typeof pr>;
type AccountFixture = { login: string; active: boolean; state: string; error?: string };
type TabFixture = {
  window_id: string;
  label: string;
  layers: { blocks: { block_id: string }[] }[];
};

type ProgramStatus = Parameters<Report>[0];

let webhooks: PullFixture;
let cards: PullFixture;
let github: {
  review: PullFixture[];
  opened: ReturnType<typeof openedPr>[];
  accounts: Record<string, AccountFixture[]>;
  error?: string | null;
  authError?: string; // what gh says when it can't list its accounts
  held?: PromiseWithResolvers<void>; // holds gh's answers about PRs, which are settled when asked
  branches?: PromiseWithResolvers<void>; // holds gh's answer about a PR's branches, so Claude stays starting
};
let rex: {
  init: string;
  refuses?: boolean;
  noApp?: boolean; // no Rex.app is viewing the list's session, only rex commands
  error?: string; // the lines of Rex's report on a config it can't reload
  reloadsAnswered?: number; // how many more reloads Rex answers before it stops answering in time
  checkError?: string; // what Rex says about a file it can't load, after "error " in its report
  checkHeld?: PromiseWithResolvers<void>; // holds Rex's answer about a file it's asked to check
  configHeld?: PromiseWithResolvers<void>; // holds Rex's next answer about where its config is
  checking?: () => void; // what else happens while Rex checks a file
  checked?: { code: number; stdout: string; stderr: string }; // Rex's whole answer about a file
  signInError?: string; // what Rex says when it can't open the tab for signing in
  waitError?: string; // what Rex says when it can't wait for that tab to close
  claude?: string; // what the agent in a tab says it's doing
  app?: string; // the name it says it under, claude-code when left out
  signInTab?: PromiseWithResolvers<void>;
  old?: boolean; // Rex is from before it could start Claude this way, or open links
  noOpen?: boolean; // the computer has no open command of its own, as on Linux
  server?: string; // the running server's version, when the rex command is newer than it
  unknownFlag?: string; // a flag Rex turns down when it opens a tab
  tabsHeld?: PromiseWithResolvers<void>; // holds Rex's next answer about which tabs are open
  cantListTabs?: boolean; // Rex fails to list the tabs
};
let tabs: TabFixture[];
// What git says a folder's origin is, by path, or null for a folder that isn't a clone.
let origins: Record<string, string | null>;
let calls: (readonly string[])[];
let statuses: ProgramStatus[];
let folder: string;
let screen: Awaited<ReturnType<typeof createTestRenderer>>;
let emit: (event: object) => void;

const run: Run = async (argv) => {
  calls.push(argv);
  const command = argv.join(" ");
  const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" });
  const failing = github.error;
  if (argv[1] === "api") await github.held?.promise;
  if (failing && argv[1] === "api") return { code: 1, stdout: "", stderr: failing };
  if (command.includes("opened: search"))
    return ok(
      JSON.stringify({ data: { viewer: { login: "alex" }, opened: { nodes: github.opened } } }),
    );
  if (command.includes("review: search"))
    return ok(
      JSON.stringify({ data: { viewer: { login: "alex" }, review: { nodes: github.review } } }),
    );
  if (command.startsWith("gh pr view")) {
    await github.branches?.promise;
    return ok(JSON.stringify({ baseRefName: "main", headRefName: "retries" }));
  }
  if (command.includes("remote get-url origin")) return originOf(argv[2] ?? "");
  if (command.startsWith("gh auth status") && github.authError)
    return { code: 1, stdout: "", stderr: github.authError };
  if (command.startsWith("gh auth status")) return ok(JSON.stringify({ hosts: github.accounts }));
  if (command.startsWith("rex config check --json /")) {
    await rex.checkHeld?.promise;
    rex.checking?.();
    if (rex.checked) return rex.checked;
  }
  // As Rex does, the error is in the report, and stderr only says there was one. The report
  // gives the file and line apart from the message.
  if (command.startsWith("rex config check --json /") && rex.checkError) {
    const [, source, message] = /^(\S+:\d+): (.*)$/s.exec(rex.checkError) ?? [];
    const diagnostics = [
      source
        ? { severity: "error", source, message }
        : { severity: "error", message: rex.checkError },
    ];
    const stderr = "Error: the configuration has errors\n";
    return { code: 1, stdout: JSON.stringify({ path: argv.at(-1), diagnostics }), stderr };
  }
  if (command.startsWith("rex config check /") && rex.checkError) {
    const stderr = "Error: the configuration has errors\n";
    return { code: 1, stdout: `path: ${argv.at(-1)}\nerror ${rex.checkError}\n`, stderr };
  }
  if (command === "rex config check --json") {
    const held = rex.configHeld;
    delete rex.configHeld; // only the next answer
    await held?.promise;
  }
  if (command.startsWith("rex config check --json")) return ok(JSON.stringify({ path: rex.init }));
  if (command === "rex --autostart=false server status --json") {
    const version = rex.server ?? (rex.old ? "0.1.0-preview.25" : "1.0.2-preview.1");
    return ok(JSON.stringify({ rex_version: version, api_revision: 37 }));
  }
  // An old Rex doesn't know the flag that gives Claude its PATH.
  if (rex.old && command === "rex version") return ok("rex 0.1.0-preview.25\ncommit: abc\n");
  if (rex.old && argv[0] === "rex" && argv.includes("--env"))
    return { code: 2, stdout: "", stderr: "Error: unknown flag: --env\n\nUsage:\n" };
  if (rex.old && command.startsWith("rex open"))
    return { code: 2, stdout: "", stderr: `Error: unknown command "open" for "rex"\n\nUsage:\n` };
  if (command === "rex session inspect --json")
    return ok(JSON.stringify(rex.noApp ? { ...VIEW, clients: VIEW.clients.slice(1) } : VIEW));
  if (command.startsWith("rex -C client:app do session.select") && rex.refuses)
    return { code: 1, stdout: "", stderr: `Error: ${REFUSES}\n` };
  if (rex.noOpen && argv[0] === "open")
    return { code: 127, stdout: "", stderr: "open is not on PATH." };
  if (rex.unknownFlag && command.startsWith("rex window new"))
    return { code: 1, stdout: "", stderr: `Error: unknown flag: ${rex.unknownFlag}\n` };
  if (command.startsWith("rex open") && rex.refuses)
    return { code: 1, stdout: "", stderr: "Rex.app is not accepting actions." };
  if (command.startsWith("rex config reload") && rex.reloadsAnswered !== undefined) {
    if (rex.reloadsAnswered === 0) return { code: TIMED_OUT, stdout: "", stderr: "" }; // stopped
    rex.reloadsAnswered--;
  }
  // As Rex does, the errors are in the report, and stderr only says there were some.
  if (command.startsWith("rex config reload") && rex.error) {
    const stderr = "Error: the configuration has errors\n";
    return { code: 1, stdout: `generation: 2\n${rex.error}\n`, stderr };
  }
  if (command.startsWith("rex window new Sign in") && rex.signInError)
    return { code: 1, stdout: "", stderr: rex.signInError };
  if (command.startsWith("rex window new Sign in"))
    return ok(JSON.stringify({ window_id: "window:9" }));
  if (command === "rex wait window:9" && rex.waitError)
    return { code: 1, stdout: "", stderr: rex.waitError };
  if (command === "rex wait window:9") await rex.signInTab?.promise;
  if (command.endsWith("program_status"))
    return ok(
      JSON.stringify({
        records: rex.claude ? [{ state: rex.claude, effective_app: rex.app ?? "claude-code" }] : [],
      }),
    );
  if (command.startsWith("rex window ls") && rex.cantListTabs)
    return { code: 1, stdout: "", stderr: "Error: request failed" };
  if (command.startsWith("rex window ls")) {
    const held = rex.tabsHeld;
    delete rex.tabsHeld; // only the next answer
    await held?.promise;
    return ok(JSON.stringify({ windows: tabs }));
  }
  return ok("");
};

// A folder under /src is a clone of the acme repo of its name on HOST, unless origins says
// otherwise. Anywhere else, only a folder origins names is a clone.
function originOf(path: string) {
  const inSrc = path.startsWith("/src/") ? `git@${HOST}:acme/${path.split("/").pop()}.git` : null;
  const origin = path in origins ? origins[path] : inSrc;
  if (!origin) return { code: 128, stdout: "", stderr: `fatal: not a git repository: ${path}\n` };
  return { code: 0, stdout: `${origin}\n`, stderr: "" };
}

// This terminal's session as Rex reports it, with Rex.app and a rex command viewing it.
const VIEW = {
  session_id: "session:1",
  clients: [
    { client_id: "client:app", info: { kind: "app" } },
    { client_id: "client:cli", info: { kind: "cli" } },
  ],
};
const REFUSES =
  "Rex.app is not accepting actions. Turn on Remote Control in its Settings under General.";
const SELECT = "rex -C client:app do session.select session_id=session:1";
// What the list asked Rex to show, in order.
const focusing = () =>
  calls
    .map((argv) => argv.join(" "))
    .filter((line) => line.includes("session.select") || /^rex (window )?focus\b/.test(line));

const follow: Follow = (onLine) => {
  emit = (event) => onLine(JSON.stringify({ type: "session_event", payload: { event } }));
  return () => {};
};
const reviewTab = {
  window_id: "window:7",
  label: "Review acme/api#12",
  layers: [{ blocks: [{ block_id: "block:7" }] }],
};

const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const inHome = (path: string) => join(folder, path);
const marksPath = (host: string) => inHome(`.local/state/rex-prs/${host}.json`);

// given: what the list runs programs with, the pretend ones unless a test wraps them.
// width: the screen's, in columns.
type OpenOptions = {
  addable?: boolean;
  given?: Run;
  which?: (program: string) => string | null;
  width?: number;
};
const onPath = (program: string) => `/bin/${program}`;
async function open({
  addable = false,
  given = run,
  which = onPath,
  width = 124,
}: OpenOptions = {}) {
  screen = await createTestRenderer({ width, height: 30 });
  const file = settingsFile(inHome(".config/rex-prs/settings.json"), folder);
  const loaded = file.load();
  if (!loaded.ok) throw new Error(loaded.error);
  const report: Report = (status) => {
    statuses.push(status);
  };
  await start({
    renderer: screen.renderer,
    host: loaded.settings.host,
    saveHost: file.saveHost,
    checkouts: file.checkouts,
    addCheckout: file.addCheckout,
    home: folder,
    agent: file.agent,
    which,
    addable,
    run: given,
    follow,
    report,
  });
  await settle();
}
async function reopen(options?: Parameters<typeof open>[0]) {
  screen.renderer.destroy();
  await open(options);
}

beforeEach(async () => {
  webhooks = pr("api", 12, "Retry webhooks", {
    reviewRequests: { nodes: [{ requestedReviewer: { login: "alex" } }] },
  });
  cards = pr("web", 59, "Show saved cards");
  github = {
    accounts: { [HOST]: account("alex") },
    review: [
      webhooks,
      cards,
      pr("infra", 70, "Bump the provider", { author: { login: "dependabot" } }),
    ],
    opened: [
      openedPr("api", 20, "Split the worker", { latestReviews: CHANGES }),
      openedPr("docs", 30, "Add a runbook"),
    ],
  };
  [tabs, calls, statuses] = [[], [], []];
  origins = {};
  folder = mkdtempSync(join(tmpdir(), "rex-prs-"));
  rex = { init: inHome("rex/init.lua") };
  write(
    inHome(".config/rex-prs/settings.json"),
    JSON.stringify({ host: HOST, checkouts: ["/src"] }),
  );
  write(marksPath(HOST), "{}");
  await open();
});
afterEach(() => {
  screen.renderer.destroy();
  rmSync(folder, { recursive: true });
});

const account = (login: string) => [{ login, active: true, state: "success" }];
const settle = () => Bun.sleep(5); // lets the pretend programs' answers arrive
const frame = async () => {
  await settle();
  await screen.flush();
  return screen.captureCharFrame();
};

async function find(text: string): Promise<[number, number]> {
  const lines = (await frame()).split("\n");
  const y = lines.findIndex((line) => line.includes(text));
  if (y < 0) throw new Error(`"${text}" isn't on screen:\n${lines.join("\n")}`);
  return [lines[y]?.indexOf(text) ?? -1, y];
}
const point = async (text: string) => screen.mockMouse.moveTo(...(await find(text)));
const click = async (text: string) => screen.mockMouse.click(...(await find(text)));
// Clicks the row itself, away from its links and buttons.
const clickRow = async (text: string) => {
  const [, y] = await find(text);
  await screen.mockMouse.click(60, y - 1);
};
const press = async (key: Parameters<typeof screen.mockInput.pressKey>[0]) => {
  await frame();
  screen.mockInput.pressKey(key);
};
const rexCall = (verb: string) =>
  calls.find(([program, , name]) => program === "rex" && name === verb);
// The lines at the bottom of the screen, below the list's empty space.
const footer = async () => {
  const lines = (await frame()).trimEnd().split("\n");
  return lines.slice(lines.findLastIndex((line) => line.trim() === "") + 1);
};

// Whether a line is filled in the theme's row color, as the PR you point at is.
const highlighted = (y: number) =>
  screen
    .captureSpans()
    .lines[y]?.spans.some((span) => rgbToHex(span.bg) === themeFrom(null, null).row);

describe("the lists", () => {
  it("show the PRs waiting for your review, the ones that name you, and the ones you opened", async () => {
    expect(await frame()).toContain("All 3");
    expect(await frame()).toContain("Show saved cards");
    await click("Tagged 1");
    expect(await frame()).toContain("Retry webhooks");
    expect(await frame()).not.toContain("Show saved cards");
    await click("My PRs 2");
    expect(await frame()).toContain("Split the worker");
    expect(await frame()).toContain("Changes requested");
  });

  it("narrow to what you search for, and typing there doesn't ack anything", async () => {
    await click("Search");
    await screen.mockInput.typeText("cards");
    expect(await frame()).toContain("Show saved cards");
    expect(await frame()).not.toContain("Retry webhooks");
    screen.mockInput.pressEscape();
    await Bun.sleep(50); // a lone Escape is told apart from a longer key sequence by waiting
    expect(await frame()).toContain("All 3");
    expect(await frame()).toContain("Retry webhooks");
  });

  it("fit a narrow pane", async () => {
    github.review = [
      pr("a-repo-whose-name-is-much-too-long-for-a-narrow-pane", 1339, "Remove the old job", {
        isDraft: true,
      }),
    ];
    await click("Refresh");
    screen.resize(80, 30);
    expect(await frame()).toMatch(/ #1339 .*Draft/);
    expect(await frame()).toContain("Refresh  ");
    expect(await frame()).toContain("Updated ");
  });

  const HINTS = [
    "↑↓ Move",
    "←→ List",
    "enter Open",
    "space Seen",
    "a Ack",
    "c Claude",
    "/ Search",
    "r Refresh",
    "s Account",
  ];

  it("name every key in an 80-column pane", async () => {
    screen.resize(80, 30);
    const shown = (await footer()).join("\n");
    for (const hint of HINTS) expect(shown).toContain(hint);
  });

  it("name every key in an 80-column pane while an error shows, and the error whole", async () => {
    const error = `Post "https://${HOST}/api/graphql": dial tcp: lookup ${HOST}: no such host`;
    github.error = error;
    await click("Refresh");
    screen.resize(80, 30);
    const shown = (await footer()).join("\n");
    expect(shown.replace(/\s/g, "")).toContain(`Refresh failed: ${error}`.replace(/\s/g, ""));
    for (const hint of HINTS) expect(shown).toContain(hint);
  });

  it("name every key on the same line as the time in a wide pane", async () => {
    write(inHome(".config/rex-prs/settings.json"), JSON.stringify({ checkouts: ["/src"] }));
    await reopen(); // with one account, so there's no account to switch to
    const [line, ...more] = await footer();
    expect(more).toEqual([]);
    for (const hint of ["Updated ", ...HINTS.slice(0, -1)]) expect(line).toContain(hint);
  });

  it("scroll with the wheel", async () => {
    github.review = Array.from({ length: 20 }, (_, i) => pr("api", i + 1, `Change ${i + 1}.`));
    await click("Refresh");
    expect(await frame()).not.toContain("Change 12.");
    for (let i = 0; i < 45; i++) await screen.mockMouse.scroll(20, 12, "down");
    expect(await frame()).toContain("Change 12.");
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
  it("come from the terminal's theme, and change with it, even with a PR pointed at", async () => {
    // At 80 columns, with no PR icons: an icon is a picture in its own colors, not the theme's.
    await reopen({ width: 80 });
    await frame(); // as reading the screen while it's drawn fails
    expect(inTheme(themeFrom(null, null))).toBe(true); // the test screen doesn't say its colors
    await point("web #59");
    screen.renderer.emit("palette", DRACULA);
    await frame();
    expect(inTheme(themeFrom(DRACULA, null))).toBe(true);
    expect(drawnColors()).toContain("#f8f8f2");
  });
});

describe("a PR's row", () => {
  // How many cells after its stripe the row's title starts: 4 with no icon, past the stripe, a cell
  // of padding and the new mark's 2 cells; 13 with one, past the icon's 7 cells and a gap of 2.
  const titleAfterStripe = (shown: string, title: string) => {
    const line = shown.split("\n").find((each) => each.includes(title)) ?? "";
    return line.indexOf(title) - line.indexOf("▎");
  };
  // The colors a mark is drawn in on the line with the text.
  const marks = async (text: string, mark: string) => {
    const [, y] = await find(text);
    return (screen.captureSpans().lines[y]?.spans ?? [])
      .filter((span) => span.text.includes(mark))
      .map(({ fg }) => rgbToHex(fg));
  };
  const theme = themeFrom(null, null);
  const shadeOf = (repo: string) => theme[SHADE[pickColor(repo)]];

  it("leaves its icon out at 80 columns", async () => {
    await reopen({ width: 80 });
    expect(titleAfterStripe(await frame(), "Retry webhooks")).toBe(4);
  });

  it("has room for its icon from 90 columns, with its time in full", async () => {
    await reopen({ width: 90 });
    const shown = await frame();
    expect(titleAfterStripe(shown, "Retry webhooks")).toBe(4 + 7 + 2);
    expect(shown).toContain("59 minutes ago");
  });

  it("has a stripe in its repo's color, the same on each PR from that repo", async () => {
    expect(shadeOf("acme/api")).not.toBe(shadeOf("acme/docs")); // so the test tells them apart
    expect(await marks("api #12", "▎")).toEqual([shadeOf("acme/api")]);
    expect(await marks("web #59", "▎")).toEqual([shadeOf("acme/web")]);
    await click("My PRs");
    expect(await marks("api #20", "▎")).toEqual([shadeOf("acme/api")]);
    expect(await marks("docs #30", "▎")).toEqual([shadeOf("acme/docs")]);
  });

  it("is as tall as a bot's row, with or without its icon", async () => {
    // A bot's row in rex-bots: a divider, a line of padding, then 3 lines for its icon and buttons.
    const rowLines = async () => {
      const lines = (await frame()).split("\n");
      const dividers = lines.flatMap((line, at) => (line.includes("▁▁▁") ? [at] : []));
      return dividers.slice(1, 4).map((at, i) => at - (dividers[i] ?? 0));
    };
    expect(await rowLines()).toEqual([5, 5, 5]);
    await reopen({ width: 80 });
    expect(await rowLines()).toEqual([5, 5, 5]);
  });

  it("marks a new PR in Rex's pink", async () => {
    expect(await marks("api #12", "●")).toEqual([theme.pink]);
  });

  it("adds no listener to the screen for each row, so a long list prints no warning", async () => {
    // Node warns, over the list, when an emitter has more than 10 listeners for one event.
    github.review = Array.from({ length: 15 }, (_, i) => pr("api", 100 + i, `Change ${i}`));
    await reopen();
    expect(await frame()).toContain("Change 0");
    for (const event of ["resize", CliRenderEvents.THEME_MODE]) {
      expect(screen.renderer.listenerCount(event)).toBeLessThanOrEqual(10);
    }
  });

  it("animates its icon only while its agent works or waits", async () => {
    const timers = spyOn(globalThis, "setInterval");
    // An icon's frames change many times a second; the list's other timers run every minute or so.
    const animated = () =>
      timers.mock.calls.map(([, ms]) => ms ?? 0).filter((ms) => ms < 60 * 1000);
    try {
      await reopen();
      await frame();
      expect(animated()).toEqual([]);
      tabs = [reviewTab];
      rex.claude = "working";
      emit({ type: "session_view_changed", payload: {} });
      emit({
        type: "block_event",
        payload: {
          block_id: "block:7",
          name: "program_status_changed",
          payload: { id: "", record: { state: "working" } },
        },
      });
      await frame();
      expect(animated()).toContain(FRAMES.working.ms);
    } finally {
      timers.mockRestore();
    }
  });

  it("goes still once its agent is done, whichever frame it had reached", async () => {
    const errors = spyOn(console, "error");
    try {
      tabs = [reviewTab];
      rex.claude = "working";
      await reopen();
      await Bun.sleep(FRAMES.working.ms * 2); // past the gear's first frame
      rex.claude = "done";
      emit({
        type: "block_event",
        payload: {
          block_id: "block:7",
          name: "program_status_changed",
          payload: { id: "", record: { state: "done" } },
        },
      });
      expect(await frame()).toContain("Claude's done");
      const said = errors.mock.calls.map((args) => args.map(String).join(" "));
      expect(said.filter((text) => text.includes("No icon frame"))).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });
});

describe("pointing at a PR", () => {
  it("shows its buttons in place of its time", async () => {
    expect(await frame()).toContain("59 minutes ago");
    expect(await frame()).not.toMatch(/Ack +Review/);
    await point("web #59");
    const [, y] = await find("web #59");
    expect((await find("Review  "))[1]).toBe(y);
    expect(await frame()).toMatch(/Ack {5}Review/); // none of the time shows between them
  });

  it("pads it, and the lines between PRs stay where they are", async () => {
    const [, y] = await find("web #59");
    const dividers = async () =>
      (await frame()).split("\n").flatMap((line, at) => (line.includes("▁▁▁") ? [at] : []));
    const before = await dividers();
    expect(before).toEqual(expect.arrayContaining([y - 2, y + 3]));
    await point("web #59");
    expect(await dividers()).toEqual(before);
    expect([y - 2, y - 1, y, y + 1, y + 2, y + 3, y + 4].map(highlighted)).toEqual([
      false,
      true,
      true,
      true,
      true,
      true,
      false,
    ]);
  });
});

describe("marks", () => {
  it("count a PR as seen once you click it, and remember that", async () => {
    expect(await frame()).toContain("● api #12");
    await clickRow("api #12");
    expect(await frame()).not.toContain("● api #12");
    await reopen();
    expect(await frame()).not.toContain("● api #12");
  });

  it("hide a PR you ack until it has new activity", async () => {
    await point("api #12");
    await click("Ack ");
    expect(await frame()).not.toContain("Retry webhooks");
    await reopen();
    expect(await frame()).not.toContain("Retry webhooks");
    webhooks.updatedAt = minutesAgo(1);
    await click("Refresh");
    expect(await frame()).toContain("Retry webhooks");
  });

  it("ack the next PR when you click the same spot again", async () => {
    await point("api #12");
    const ack = await find("Ack ");
    await screen.mockMouse.click(...ack);
    await frame();
    await screen.mockMouse.click(...ack);
    expect(await frame()).toContain("All 1");
    expect(await frame()).toContain("Bump the provider");
  });

  it("from two open lists don't undo each other", async () => {
    marksFile(marksPath(HOST)).update((marks) => ({
      ...marks,
      "acme/web#59": { at: cards.updatedAt, state: "done" },
    }));
    await clickRow("api #12");
    await reopen();
    expect(await frame()).not.toContain("Show saved cards");
    expect(await frame()).not.toContain("● api #12");
  });
});

describe("Claude", () => {
  it("reviews a PR in a new Rex tab, started without a shell", async () => {
    webhooks.title = "Retry $(touch /tmp/owned) webhooks";
    await click("Refresh");
    await point("api #12");
    await click("Review  ");
    await frame();
    const call = rexCall("new") ?? [];
    expect(call.slice(0, 11)).toEqual([
      "rex",
      "window",
      "new",
      "Review acme/api#12",
      "--cwd",
      "/src/api",
      "--shell=none",
      "--env",
      "PATH",
      "--",
      "/bin/claude",
    ]);
    expect(call).toHaveLength(13);
    expect(call[11]).toBe("--"); // so the prompt is read as the prompt, whatever it starts with
    expect(call[12]).toContain("> Retry $(touch /tmp/owned) webhooks");
    expect(await frame()).toContain("● api #12"); // reviewing doesn't mark it seen
  });

  it.each([
    ["top", -1],
    ["bottom", 1],
  ])("also starts from the %s edge of the button", async (_edge, offset) => {
    await point("api #12");
    const [x, y] = await find("Review  ");
    await screen.mockMouse.click(x, y + offset);
    await frame();
    expect(rexCall("new")?.[3]).toBe("Review acme/api#12");
  });

  it("says so when Rex is too old to start it, and what to do", async () => {
    rex.old = true;
    await point("api #12");
    await click("Review  ");
    expect(await frame()).toContain("This needs a newer Rex than 0.1.0-preview.25. Update Rex");
    expect(await frame()).not.toContain("unknown flag");
  });

  // After the Rex app updates, its new rex command knows --env, but the server still running
  // starts the program without it.
  it("says so when the running Rex is too old to start it, though its rex command is newer", async () => {
    rex.server = "0.1.0-preview.25";
    await point("api #12");
    await click("Review  ");
    expect(await frame()).toContain("This needs a newer Rex than 0.1.0-preview.25. Update Rex");
    expect(rexCall("new")).toBeUndefined();
  });

  // Rex's changelog adds --env in 0.1.0-preview.26, so that server and every later one start it.
  for (const server of ["0.1.0-preview.26", "1.0.0-preview.1", "1.0.0"]) {
    it(`starts it on a Rex server as new as ${server}`, async () => {
      rex.server = server;
      await point("api #12");
      await click("Review  ");
      expect(await frame()).not.toContain("newer Rex");
      expect(rexCall("new")?.[3]).toBe("Review acme/api#12");
    });
  }

  it("shows Rex's own error for a flag that a newer Rex wouldn't know either", async () => {
    rex.unknownFlag = "--cwdd";
    await point("api #12");
    await click("Review  ");
    expect(await frame()).toContain("Rex: Error: unknown flag: --cwdd");
    expect(await frame()).not.toContain("newer Rex");
  });

  it("is gone to when its tab is already open: Rex.app shows the tab", async () => {
    tabs = [reviewTab];
    emit({ type: "session_view_changed", payload: {} });
    expect(await frame()).toContain("Claude's tab");
    await point("api #12");
    await click("Go to");
    await frame();
    expect(focusing()).toEqual([`${SELECT} window_id=window:7`, "rex focus window:7"]);
    expect(rexCall("new")).toBeUndefined();
  });

  it("goes to the pane its agent is in", async () => {
    tabs = [reviewTab];
    rex.claude = "done";
    emit({ type: "session_view_changed", payload: {} });
    await point("api #12");
    await click("Go to");
    await frame();
    expect(focusing()).toEqual([`${SELECT} window_id=window:7`, "rex focus block:7"]);
  });

  it("says to turn on Remote Control when Rex.app won't switch tabs", async () => {
    tabs = [reviewTab];
    rex.refuses = true; // Remote Control is off
    emit({ type: "session_view_changed", payload: {} });
    await point("api #12");
    await click("Go to");
    const shown = (await frame()).replace(/\s+/g, " "); // as one line: the message wraps
    expect(shown).toContain(`Could not go back to "Review acme/api#12": ${REFUSES}`);
    expect(focusing()).toEqual([`${SELECT} window_id=window:7`]);
  });

  it("is focused through the Rex server when no Rex.app is viewing the list", async () => {
    tabs = [reviewTab];
    rex.noApp = true;
    emit({ type: "session_view_changed", payload: {} });
    await point("api #12");
    await click("Go to");
    await frame();
    expect(focusing()).toEqual(["rex window focus window:7"]);
  });

  it("is gone to when you click what its agent is doing", async () => {
    tabs = [reviewTab];
    rex.claude = "done";
    emit({ type: "session_view_changed", payload: {} });
    await click("Claude's done");
    await frame();
    expect(focusing()).toEqual([`${SELECT} window_id=window:7`, "rex focus block:7"]);
  });

  it("keeps its tab when Rex fails to list the tabs for a moment", async () => {
    tabs = [reviewTab];
    emit({ type: "session_view_changed", payload: {} });
    expect(await frame()).toContain("Claude's tab");
    rex.cantListTabs = true;
    emit({ type: "session_view_changed", payload: {} });
    expect(await frame()).toContain("Claude's tab");
  });

  it("is returned to when its tab is open, even with a mistake in the settings", async () => {
    tabs = [reviewTab];
    emit({ type: "session_view_changed", payload: {} });
    write(inHome(".config/rex-prs/settings.json"), `{ "checkouts": ["/src"], }`);
    await point("api #12");
    await click("Go to");
    expect((await frame()).replace(/\s+/g, " ")).not.toContain("not valid"); // wherever it wraps
    expect(focusing()).toContain(`${SELECT} window_id=window:7`);
  });

  describe("in its tab", () => {
    const step = async (state: string) => {
      rex.claude = state;
      emit({
        type: "block_event",
        payload: {
          block_id: "block:7",
          name: "program_status_changed",
          payload: { id: "", record: { state } },
        },
      });
      return frame();
    };
    beforeEach(() => {
      tabs = [reviewTab];
    });

    it("shows on the PR what it's doing, as that changes", async () => {
      expect(await step("working")).toContain("Claude's working");
      expect(await step("blocked")).toContain("Claude needs you");
      await point("api #12");
      expect(await step("done")).toContain("Claude's done");
      expect(await step("error")).toContain("Claude failed");
    });

    it("isn't looked up again for each step it takes", async () => {
      await step("working");
      const before = calls.length;
      await step("working");
      expect(calls).toHaveLength(before);
    });
  });

  it("revises a PR you opened once it has feedback, and leaves the worktree to Claude", async () => {
    await click("My PRs");
    const [, y] = await find("docs #30");
    expect((await frame()).split("\n")[y]).not.toContain("Revise");
    await point("api #20");
    await click("Revise  ");
    await frame();
    expect(rexCall("new")?.slice(3, 6)).toEqual(["Revise acme/api#20", "--cwd", "/src/api"]);
    expect(rexCall("new")?.at(-1)).toContain("the PR's branch, retries,");
    expect(calls.filter((argv) => argv[0] === "git" && argv.includes("worktree"))).toEqual([]);
  });

  it("goes back to an open Revise tab once the PR's feedback is answered, until the tab closes", async () => {
    tabs = [{ ...reviewTab, window_id: "window:8", label: "Revise acme/docs#30" }];
    emit({ type: "session_view_changed", payload: {} });
    await click("My PRs");
    await point("docs #30");
    await press("c");
    await click("Go to");
    await frame();
    const shown = focusing().filter((line) => line === `${SELECT} window_id=window:8`);
    expect(shown).toHaveLength(2);
    expect(await frame()).not.toContain("no feedback");
    tabs = [];
    emit({ type: "session_view_changed", payload: {} });
    expect(await frame()).not.toContain("Claude's tab");
    await press("c");
    expect(await frame()).toContain("This PR has no feedback for Claude to work on yet.");
  });

  it("doesn't start on a PR with no feedback when its tab closed since the list looked", async () => {
    tabs = [{ ...reviewTab, window_id: "window:8", label: "Revise acme/docs#30" }];
    emit({ type: "session_view_changed", payload: {} });
    await click("My PRs");
    await point("docs #30");
    expect(await frame()).toContain("Go to");
    tabs = []; // and Rex hasn't said so yet
    await press("c");
    await frame();
    expect(rexCall("new")).toBeUndefined();
    expect(await frame()).toContain(
      `Could not go back to "Revise acme/docs#30": Its tab has closed.`,
    );
  });

  it("starts again on a PR it can start when its tab closed since the list looked", async () => {
    tabs = [reviewTab];
    emit({ type: "session_view_changed", payload: {} });
    await point("api #12");
    expect(await frame()).toContain("Go to");
    tabs = []; // and Rex hasn't said so yet
    await click("Go to");
    await frame();
    expect(rexCall("new")?.[3]).toBe("Review acme/api#12");
    expect(await frame()).not.toContain("Its tab has closed.");
  });

  it("starts again on a PR it can start when its tab closed as the list was looking at the tabs", async () => {
    tabs = [reviewTab];
    emit({ type: "session_view_changed", payload: {} });
    await point("api #12");
    expect(await frame()).toContain("Go to");
    tabs = [];
    rex.tabsHeld = Promise.withResolvers<void>(); // Rex is slow to say which tabs are left
    const looking = rex.tabsHeld;
    emit({ type: "session_view_changed", payload: {} });
    await click("Go to");
    await frame();
    looking.resolve();
    await frame();
    expect(rexCall("new")?.[3]).toBe("Review acme/api#12");
    expect(await frame()).not.toContain("Its tab has closed.");
  });

  it("says why when you ask it to revise a PR you opened that has no feedback, until a refresh", async () => {
    await click("My PRs");
    await point("docs #30");
    await press("c");
    expect(await frame()).toContain("This PR has no feedback for Claude to work on yet.");
    expect(rexCall("new")).toBeUndefined();
    await click("Refresh");
    expect(await frame()).not.toContain("no feedback");
  });

  it("stops saying a PR has no feedback once you move to another PR", async () => {
    await click("My PRs");
    await point("docs #30");
    await press("c");
    expect(await frame()).toContain("no feedback");
    await point("api #20");
    expect(await frame()).not.toContain("no feedback");
    expect(await frame()).toContain("Updated");
  });

  it("says it's still starting on another PR when you ask for a second one", async () => {
    github.branches = Promise.withResolvers<void>();
    await point("api #12");
    await click("Review  ");
    await point("web #59");
    await click("Review  ");
    expect(await frame()).toContain("Claude is starting on another PR. Try again once it has.");
    github.branches.resolve();
  });

  it("stops saying to try again once Claude has started on the other PR", async () => {
    github.branches = Promise.withResolvers<void>();
    await point("api #12");
    await click("Review  ");
    await point("web #59");
    await click("Review  ");
    expect(await frame()).toContain("Try again once it has.");
    github.branches.resolve();
    expect(await frame()).not.toContain("Try again once it has.");
  });

  it("says it's already starting when you ask again for the same PR", async () => {
    github.branches = Promise.withResolvers<void>();
    await point("api #12");
    await click("Review  ");
    await press("c");
    expect(await frame()).toContain("Claude is already starting on this PR.");
    github.branches.resolve();
  });
});

describe("finding your clone", () => {
  const settingsPath = () => inHome(".config/rex-prs/settings.json");
  const settings = () => JSON.parse(readFileSync(settingsPath(), "utf8"));
  const clone = (path: string, origin: string) => {
    mkdirSync(inHome(`${path}/.git`), { recursive: true });
    origins[inHome(path)] = origin;
  };
  const review = async () => {
    await point("api #12");
    await click("Review  ");
  };
  const asked = async () => (await frame()).replace(/\s+/g, " "); // as one line: the question wraps
  const QUESTION = "Found acme/api in ~/work/acme. Add ~/work/acme to your clone folders";
  const NOT_FOUND = `No clone of acme/api with its origin on ${HOST}`;

  beforeEach(() => {
    write(settingsPath(), JSON.stringify({ host: HOST }));
    clone("work/acme/api", `git@${HOST}:acme/api.git`);
  });

  it.each([
    ["key", () => press("y")],
    ["click", () => click("Add y")],
  ])("offers to add the folder that holds it, then starts Claude there: %s", async (_how, add) => {
    await review();
    expect(await asked()).toContain(QUESTION);
    await add();
    await frame();
    const call = rexCall("new")?.slice(3, 6);
    expect(call).toEqual(["Review acme/api#12", "--cwd", inHome("work/acme/api")]);
    expect(settings()).toEqual({ host: HOST, checkouts: ["~/work/acme"] });
    expect(await asked()).not.toContain(QUESTION);
  });

  it("adds the folder to the ones you have when the clone isn't in them", async () => {
    write(settingsPath(), JSON.stringify({ host: HOST, checkouts: ["/src"] }));
    origins["/src/api"] = null;
    await review();
    await press("y");
    await frame();
    expect(rexCall("new")?.slice(5, 6)).toEqual([inHome("work/acme/api")]);
    expect(settings()).toEqual({ host: HOST, checkouts: ["/src", "~/work/acme"] });
  });

  it("starts nothing and changes nothing when you choose Not now, and asks again next time", async () => {
    await review();
    await click("Not now");
    expect(await asked()).not.toContain(QUESTION);
    expect(rexCall("new")).toBeUndefined();
    expect(settings()).toEqual({ host: HOST });
    await review();
    expect(await asked()).toContain(QUESTION);
  });

  it("says where it looked when the only folder of that name has its origin on another host", async () => {
    origins[inHome("work/acme/api")] = "git@github.com:acme/api.git";
    await review();
    expect(await asked()).toContain(`${NOT_FOUND} in your home folder up to 5 levels down.`);
    expect(await asked()).not.toContain("Found acme/api");
  });

  it("names your folders too when the clone is in none of them", async () => {
    rmSync(inHome("work"), { recursive: true });
    write(settingsPath(), JSON.stringify({ host: HOST, checkouts: ["/src"] }));
    origins["/src/api"] = null;
    await review();
    expect(await asked()).toContain(`${NOT_FOUND} in`);
    expect(await asked()).toContain("src, or in your home folder"); // the line can break after the /
  });

  it("doesn't look in Documents, which macOS asks your leave to read", async () => {
    rmSync(inHome("work"), { recursive: true });
    clone("Documents/api", `git@${HOST}:acme/api.git`);
    await review();
    expect(await asked()).toContain(NOT_FOUND);
    expect(calls.some((argv) => argv.includes(inHome("Documents/api")))).toBe(false);
  });

  it("looks through a home folder that is itself a clone, as when it holds dotfiles", async () => {
    mkdirSync(inHome(".git"));
    await review();
    expect(await asked()).toContain(QUESTION);
  });

  it("hides the offer to add the list to Rex until you answer", async () => {
    await reopen({ addable: true });
    expect(await frame()).toContain("Add this list to Rex");
    await review();
    expect(await frame()).not.toContain("Add this list to Rex");
    await press("n");
    expect(await frame()).toContain("Add this list to Rex");
    expect(settings()).toEqual({ host: HOST });
  });
});

describe("another agent", () => {
  const choose = (agent: unknown) =>
    write(inHome(".config/rex-prs/settings.json"), JSON.stringify({ checkouts: ["/src"], agent }));
  const step = async (state: string) => {
    rex.claude = state;
    emit({
      type: "block_event",
      payload: {
        block_id: "block:7",
        name: "program_status_changed",
        payload: { id: "", record: { state } },
      },
    });
    return frame();
  };

  it("starts in Claude's place once the settings choose it, without a restart", async () => {
    choose("codex");
    await click("Refresh");
    expect(await frame()).toContain("c Codex");
    await point("api #12");
    await click("Review  ");
    await frame();
    const call = rexCall("new") ?? [];
    expect(call.slice(9, 11)).toEqual(["--", "/bin/codex"]);
    expect(call).toHaveLength(12);
    expect(call[11]).toContain("Retry webhooks");
  });

  it("is started as a command the settings give in full, with the prompt last", async () => {
    choose(["my-agent", "--fast"]);
    await click("Refresh");
    await point("api #12");
    await click("Review  ");
    await frame();
    const call = rexCall("new") ?? [];
    expect(call.slice(10, 12)).toEqual(["/bin/my-agent", "--fast"]);
    expect(call).toHaveLength(13);
  });

  it("is named when it isn't installed", async () => {
    choose("gemini");
    await click("Refresh");
    await reopen({ which: (program: string) => (program === "gemini" ? null : `/bin/${program}`) });
    await point("api #12");
    await click("Review  ");
    expect(await frame()).toContain("gemini is not on PATH.");
    expect(rexCall("new")).toBeUndefined();
  });

  it("names itself in what it says it's doing, when it reports that", async () => {
    tabs = [reviewTab];
    rex.app = "codex";
    emit({ type: "session_view_changed", payload: {} });
    expect(await step("working")).toContain("Codex's working");
    expect(await step("done")).toContain("Codex's done");
  });

  it("isn't taken for another program in its tab that reports a status of its own", async () => {
    tabs = [reviewTab];
    rex.app = "make";
    emit({ type: "session_view_changed", payload: {} });
    const screen = await step("working");
    expect(screen).not.toContain("working");
    expect(screen).toContain("Claude's tab");
  });

  it("says why when the settings name no agent it knows", async () => {
    choose("hal");
    await point("api #12");
    await click("Review  ");
    expect((await frame()).replace(/\s+/g, " ")).toContain(`"agent" must be one of claude, codex`);
  });
});

describe("the rex-prs skill", () => {
  const SKILLS = [".claude/skills/rex-prs/SKILL.md", ".agents/skills/rex-prs/SKILL.md"];

  it("is written where agents look for skills, by the installed program", async () => {
    await reopen({ addable: true });
    for (const skill of SKILLS) expect(readFileSync(inHome(skill), "utf8")).toBe(SKILL);
  });

  it("isn't written by a list run from its source", async () => {
    await reopen();
    for (const skill of SKILLS) expect(existsSync(inHome(skill))).toBe(false);
  });

  it("says when it can't be written, and the list still works", async () => {
    write(inHome(".claude"), ""); // a file where the skills' folder goes
    await reopen({ addable: true });
    const screen = await frame();
    expect(screen).toContain("The rex-prs skill couldn't be written");
    expect(screen).toContain("Retry webhooks");
  });
});

describe("the keyboard", () => {
  it("can do what the mouse does", async () => {
    await press("ARROW_DOWN");
    await press("RETURN");
    await frame();
    expect(calls).toContainEqual(["rex", "open", `https://${HOST}/acme/api/pull/12`]);
    await press(" ");
    expect(await frame()).not.toContain("● api #12");
    await press("a");
    expect(await frame()).not.toContain("Show saved cards");
    await press("c");
    await frame();
    expect(rexCall("new")?.[3]).toBe("Review acme/infra#70");
    await press("ARROW_RIGHT");
    await press("ARROW_RIGHT");
    expect(await frame()).toContain("Split the worker");
  });
});

describe("GitHub", () => {
  it("opens a PR in the browser when you click its title, without marking it seen", async () => {
    await click("Retry webhooks");
    await frame();
    expect(calls).toContainEqual(["rex", "open", `https://${HOST}/acme/api/pull/12`]);
    expect(await frame()).toContain("● api #12");
  });

  it("opens a PR in the browser even when the Rex app doesn't accept actions", async () => {
    rex.refuses = true;
    await click("Retry webhooks");
    expect(await frame()).not.toContain("not accepting actions");
    expect(calls).toContainEqual(["open", `https://${HOST}/acme/api/pull/12`]);
  });

  // Rex's changelog adds rex open in 0.1.0-preview.26, with --env.
  it("says to update Rex when it's too old to open a PR and the computer can't either", async () => {
    rex.old = true;
    rex.noOpen = true;
    await click("Retry webhooks");
    expect(await frame()).toContain("This needs a newer Rex than 0.1.0-preview.25. Update Rex");
    expect(await frame()).not.toContain("unknown command");
  });

  it("leaves the last good list on screen when a refresh fails, and says why", async () => {
    github.error = "HTTP 502";
    await click("Refresh");
    expect(await frame()).toContain("Refresh failed: HTTP 502");
    expect(await frame()).toContain("Retry webhooks");
  });

  it("says why when the first load fails, and recovers when you refresh", async () => {
    github.error = "HTTP 401";
    await reopen();
    expect(await frame()).toContain("gh is not signed in to ghe.example.com");
    github.error = null;
    await click("Refresh");
    expect(await frame()).toContain("Retry webhooks");
  });

  // What gh printed with an account but no token for it, so GitHub answered as to anyone.
  const ANONYMOUS_LIMIT =
    "gh: API rate limit exceeded for 203.0.113.7. (But here's the good news: Authenticated requests get a higher rate limit. Check out the documentation for more details.) (HTTP 403)";

  it("says gh is not signed in, not to wait, when GitHub answers as to someone not signed in", async () => {
    github.error = ANONYMOUS_LIMIT;
    await reopen();
    expect(await frame()).toContain("gh is not signed in to ghe.example.com");
    expect(await frame()).not.toContain("rate limit");
  });

  it("says how to sign in when gh can't list its accounts, without naming a host", async () => {
    github.authError = "To get started with GitHub CLI, please run:  gh auth login";
    rmSync(inHome(".config"), { recursive: true });
    await reopen();
    expect(await frame()).toContain("gh is not signed in to GitHub. Run: gh auth login");
    expect(await frame()).not.toContain("--hostname");
  });

  it("says to wait when your account reaches GitHub's rate limit", async () => {
    github.error = "gh: API rate limit exceeded for user ID 1234567. (HTTP 403)";
    await reopen();
    expect(await frame()).toContain("GitHub's rate limit was reached. Try again in a few minutes.");
  });

  it.each([
    ["click", () => click("Sign in enter")],
    ["key", () => press("RETURN")],
  ])(
    "offers to sign in again when gh's sign-in to your host stops working, and shows your PRs once you have: %s",
    async (_how, signIn) => {
      github.error = "HTTP 401: Bad credentials (https://ghe.example.com/api/graphql)";
      rex.signInTab = Promise.withResolvers<void>();
      await reopen();
      expect(await frame()).toContain("gh is not signed in to ghe.example.com");
      await signIn();
      expect(await frame()).toContain("Finish signing in");
      github.error = null;
      rex.signInTab.resolve();
      expect(await frame()).toContain("Retry webhooks");
    },
  );

  it("signs in again to your host with the gh the list uses", async () => {
    github.error = ANONYMOUS_LIMIT;
    await reopen();
    await click("Sign in enter");
    await frame();
    expect(rexCall("new")).toEqual([
      "rex",
      "window",
      "new",
      "Sign in to GitHub",
      "--interactive",
      "--json",
      "--",
      "/usr/bin/env",
      `PATH=${process.env.PATH}`,
      "gh",
      "auth",
      "login",
      "--hostname",
      HOST,
    ]);
  });

  it("offers to sign in again when the tab closes and gh still isn't signed in", async () => {
    github.error = ANONYMOUS_LIMIT;
    rex.signInTab = Promise.withResolvers<void>();
    await reopen();
    await click("Sign in enter");
    expect(await frame()).not.toContain("Sign in enter");
    rex.signInTab.resolve();
    expect(await frame()).toContain("Sign in enter");
    expect(await frame()).not.toContain("Finish signing in");
  });

  const OFFLINE = `Post "https://${HOST}/api/graphql": dial tcp: lookup ${HOST}: no such host`;
  // Why loading failed, what gh said, and what the list says.
  const OTHER_FAILURES = [
    [
      "GitHub's rate limit is reached",
      "gh: API rate limit exceeded for user ID 1234567. (HTTP 403)",
      "GitHub's rate limit was reached. Try again in a few minutes.",
    ],
    ["you're offline", OFFLINE, OFFLINE],
    ["GitHub fails", "HTTP 502", "HTTP 502"],
  ];

  it.each(OTHER_FAILURES)(
    "offers only Refresh when loading fails because %s",
    async (_why, error) => {
      github.error = error;
      await reopen();
      expect(await frame()).toContain("Click Refresh to try again.");
      expect(await frame()).not.toContain("Sign in");
      await press("RETURN");
      expect(rexCall("new")).toBeUndefined();
    },
  );

  // The characters on screen in order, wherever the lines wrap, without the Sign in button.
  const read = async () => (await frame()).replace("Sign in l", "").replace(/[\s▄▀]/g, "");
  const SIGNED_OUT = `Refresh failed: gh is not signed in to ${HOST}. Run: gh auth login --hostname ${HOST}`;

  it.each([
    ["click", () => click("Sign in l")],
    ["key", () => press("l")],
  ])(
    "offers to sign in again when a refresh finds gh signed out, keeps your PRs, and updates them once you have: %s",
    async (_how, signIn) => {
      github.error = ANONYMOUS_LIMIT;
      rex.signInTab = Promise.withResolvers<void>();
      await click("Refresh");
      expect(await read()).toContain(SIGNED_OUT.replace(/\s/g, ""));
      expect(await frame()).toContain("Retry webhooks");
      await signIn();
      expect(await frame()).toContain("Finish signing in");
      expect(rexCall("new")).toEqual([
        "rex",
        "window",
        "new",
        "Sign in to GitHub",
        "--interactive",
        "--json",
        "--",
        "/usr/bin/env",
        `PATH=${process.env.PATH}`,
        "gh",
        "auth",
        "login",
        "--hostname",
        HOST,
      ]);
      github.error = null;
      github.review.push(pr("api", 1, "Fix the build"));
      rex.signInTab.resolve();
      expect(await frame()).toContain("Fix the build");
      expect(await frame()).not.toContain("Sign in");
      expect(await frame()).not.toContain("not signed in");
    },
  );

  it("keeps why Claude couldn't start on screen when a refresh then finds gh signed out", async () => {
    write(inHome(".config/rex-prs/settings.json"), JSON.stringify({ host: HOST }));
    github.error = ANONYMOUS_LIMIT;
    github.held = Promise.withResolvers<void>();
    await click("Refresh");
    await point("api #12");
    await click("Review  ");
    expect(await frame()).toContain("No clone of acme/api");
    github.held.resolve();
    expect(await frame()).toContain("Sign in l");
    expect(await frame()).toContain("No clone of acme/api");
  });

  it("says why the tab for signing in didn't open, while your PRs are on screen", async () => {
    github.error = ANONYMOUS_LIMIT;
    rex.signInError = "Error: session not found";
    await click("Refresh");
    await press("l");
    expect(await frame()).toContain("Rex: Error: session not found");
    expect(await frame()).toContain("Sign in l");
  });

  // Rex's changelog adds --interactive after 0.1.0-preview.13.
  it("says to update Rex when it's too old to open the tab for signing in", async () => {
    github.error = ANONYMOUS_LIMIT;
    rex.unknownFlag = "--interactive";
    await click("Refresh");
    await press("l");
    expect(await frame()).toContain("This needs a newer Rex. Update Rex");
    expect(await frame()).not.toContain("unknown flag");
  });

  it("says why when Rex can't wait for the tab for signing in to close", async () => {
    github.error = ANONYMOUS_LIMIT;
    rex.waitError = "Error: lost the connection to the server";
    await click("Refresh");
    await press("l");
    expect(await frame()).toContain("Rex: Error: lost the connection to the server");
  });

  it("shows your PRs once you've signed in, even when a refresh was already under way", async () => {
    github.error = ANONYMOUS_LIMIT;
    rex.signInTab = Promise.withResolvers<void>();
    await click("Refresh");
    await press("l");
    github.held = Promise.withResolvers<void>();
    await press("r"); // gh is asked before it has the new sign-in
    github.error = null;
    github.review.push(pr("api", 1, "Fix the build"));
    rex.signInTab.resolve();
    await frame();
    github.held.resolve();
    expect(await frame()).toContain("Fix the build");
    expect(await frame()).not.toContain("Sign in");
  });

  it("shows your PRs once you've signed in, even when a refresh was finishing as you did", async () => {
    github.error = ANONYMOUS_LIMIT;
    rex.signInTab = Promise.withResolvers<void>();
    await click("Refresh");
    await press("l");
    rex.tabsHeld = Promise.withResolvers<void>(); // Rex is slow to say which tabs are open
    const looking = rex.tabsHeld;
    await press("r"); // gh is asked before it has the new sign-in
    await frame();
    github.error = null;
    github.review.push(pr("api", 1, "Fix the build"));
    rex.signInTab.resolve();
    await frame();
    looking.resolve();
    expect(await frame()).toContain("Fix the build");
    expect(await frame()).not.toContain("Sign in");
  });

  it("offers to sign in again when the tab closes and a refresh still finds gh signed out", async () => {
    github.error = ANONYMOUS_LIMIT;
    rex.signInTab = Promise.withResolvers<void>();
    await click("Refresh");
    await press("l");
    expect(await frame()).not.toContain("Sign in l");
    rex.signInTab.resolve();
    expect(await frame()).toContain("Sign in l");
    expect(await frame()).toContain("Retry webhooks");
  });

  it("names enter as the key that signs in when the offer takes the place of your PRs", async () => {
    github.error = "HTTP 401: Bad credentials (https://ghe.example.com/api/graphql)";
    await reopen();
    const shown = (await footer()).join("\n");
    expect(shown).toContain("enter Sign in");
    expect(shown).not.toContain("enter Open");
  });

  it("names l as the key that signs in when the offer is above your PRs", async () => {
    github.error = ANONYMOUS_LIMIT;
    await click("Refresh");
    const shown = (await footer()).join("\n");
    expect(shown).toContain("l Sign in");
    expect(shown).toContain("enter Open");
  });

  it("shows the offer to sign in again and its reason whole in an 80-column pane", async () => {
    github.error = ANONYMOUS_LIMIT;
    await click("Refresh");
    screen.resize(80, 30);
    expect(await frame()).toContain("Sign in l");
    expect(await read()).toContain(SIGNED_OUT.replace(/\s/g, ""));
  });

  it.each(OTHER_FAILURES)(
    "says only why when a refresh fails because %s",
    async (_why, error, shown) => {
      github.error = error;
      await click("Refresh");
      expect(await read()).toContain(`Refresh failed: ${shown}`.replace(/\s/g, ""));
      expect(await frame()).toContain("Retry webhooks");
      expect(await frame()).not.toContain("Sign in");
      await press("l");
      expect(rexCall("new")).toBeUndefined();
    },
  );
});

describe("the list's tab", () => {
  const UNMARKED: ProgramStatus = { state: "idle", app: "github" }; // Rex gives the tab GitHub's icon
  const marked = (message: string): ProgramStatus => ({ state: "done", app: "github", message });
  async function arrive(...prs: PullFixture[]) {
    github.review.push(...prs);
    await click("Refresh");
    await frame();
  }

  it("is marked when a PR arrives, but not for the ones already there at the start", async () => {
    expect(statuses).toEqual([UNMARKED]);
    await arrive(pr("api", 1, "Fix\u0007 the build"));
    expect(statuses).toEqual([UNMARKED, marked("Review · api#1: Fix the build")]);
  });

  it("counts the PRs that are still new", async () => {
    await arrive(pr("api", 2, "Fix the build"));
    await arrive(pr("web", 1, "Fix the tests"));
    expect(statuses.at(-1)).toEqual(marked("Review · web#1 and 1 more"));
  });

  it("isn't marked again by a refresh that brings nothing new", async () => {
    await arrive(pr("api", 1, "Fix the build"));
    await arrive();
    expect(statuses).toHaveLength(2);
  });

  it.each([
    ["you've seen the new PRs", () => clickRow("api #1 "), UNMARKED],
    [
      "the new PRs leave the list",
      () => {
        github.review.pop();
        return click("Refresh");
      },
      UNMARKED,
    ],
    ["you switch account", () => click(HOST), UNMARKED],
    ["you close the list", () => screen.renderer.destroy(), { state: "clear" }],
  ] as const)("is no longer marked once %s", async (_when, act, status) => {
    await arrive(pr("api", 1, "Fix the build"));
    await act();
    await settle();
    expect(statuses.slice(2)).toEqual([status]);
  });
});

describe("the first run", () => {
  const asNewUser = () => {
    rmSync(inHome(".config"), { recursive: true });
    rmSync(inHome(".local"), { recursive: true });
  };

  it("goes straight to your PRs when gh has one account", async () => {
    asNewUser();
    await reopen();
    expect(await frame()).toContain("Retry webhooks");
    expect(await frame()).not.toContain("s Account");
  });

  it("starts with nothing marked as new, until a PR has new activity", async () => {
    asNewUser();
    await reopen();
    expect(await frame()).not.toContain("●");
    webhooks.updatedAt = minutesAgo(1);
    await click("Refresh");
    expect(await frame()).toContain("● api #12");
  });

  it("starts Claude once you've said where your clones are, without a restart", async () => {
    asNewUser();
    await reopen();
    await point("api #12");
    await click("Review  ");
    expect(await frame()).toContain("No clone of acme/api");
    write(inHome(".config/rex-prs/settings.json"), JSON.stringify({ checkouts: ["/src"] }));
    await click("Review  ");
    await frame();
    expect(rexCall("new")?.slice(3, 6)).toEqual(["Review acme/api#12", "--cwd", "/src/api"]);
  });

  it("says what's wrong with the settings when Claude can't use them", async () => {
    asNewUser();
    await reopen();
    write(inHome(".config/rex-prs/settings.json"), JSON.stringify({ checkouts: "src" }));
    await point("api #12");
    await click("Review  ");
    const shown = (await frame()).replace(/\s+/g, " "); // as one line: where it wraps depends on the temp folder's path
    expect(shown).toContain(`"checkouts" must be a list of folders`);
  });

  it.each([
    ["click", () => click(`${HOST} (alex)`)],
    ["key", () => press("2")],
  ])(
    "asks which account when there are several, and remembers your answer: %s",
    async (_how, answer) => {
      asNewUser();
      github.accounts = { "github.com": account("alex-home"), [HOST]: account("alex") };
      await reopen();
      expect(await frame()).toContain("Which GitHub account");
      await answer();
      expect(await frame()).toContain("Retry webhooks");
      await reopen();
      expect(await frame()).toContain("Retry webhooks");
    },
  );

  it("lets you switch account later", async () => {
    github.accounts = { "github.com": account("alex-home"), [HOST]: account("alex") };
    await click(HOST);
    expect(await frame()).toContain("Which GitHub account");
    expect(await frame()).not.toContain("Retry webhooks");
    await press("2");
    expect(await frame()).toContain("Retry webhooks");
  });

  it("offers to sign in when gh has no account, and carries on once you have", async () => {
    asNewUser();
    github.accounts = {};
    rex.signInTab = Promise.withResolvers<void>();
    await reopen();
    await click("Sign in enter");
    expect(await frame()).toContain("Finish signing in");
    github.accounts = { [HOST]: account("alex") };
    rex.signInTab.resolve();
    expect(await frame()).toContain("Retry webhooks");
    expect(rexCall("new")?.[3]).toBe("Sign in to GitHub");
  });

  it("signs in with the gh the list uses, which finds git, whatever your shell's PATH", async () => {
    asNewUser();
    github.accounts = {};
    await reopen();
    await click("Sign in enter");
    await frame();
    expect(rexCall("new")).toEqual([
      "rex",
      "window",
      "new",
      "Sign in to GitHub",
      "--interactive",
      "--json",
      "--",
      "/usr/bin/env",
      `PATH=${process.env.PATH}`,
      "gh",
      "auth",
      "login",
    ]);
  });

  it("leaves the sign-in tab's PATH alone when the list has none of its own", async () => {
    asNewUser();
    github.accounts = {};
    await reopen();
    const path = process.env.PATH;
    delete process.env.PATH;
    try {
      await click("Sign in enter");
      await frame();
    } finally {
      process.env.PATH = path;
    }
    expect(rexCall("new")?.slice(7)).toEqual(["gh", "auth", "login"]);
  });

  const checked = (error: string) => [{ login: "alex", active: true, state: "error", error }];

  it("offers to sign in when GitHub turns down gh's token for your account", async () => {
    asNewUser();
    github.accounts = { [HOST]: checked(`HTTP 401: Bad credentials (https://${HOST}/api/v3/)`) };
    await reopen();
    expect(await frame()).toContain("Sign in to GitHub to see your PRs.");
  });

  it("goes straight to your PRs when gh couldn't check your account, as when offline", async () => {
    asNewUser();
    const offline = `Get "https://${HOST}/api/v3/": dial tcp: lookup ${HOST}: no such host`;
    github.accounts = { [HOST]: checked(offline) };
    await reopen();
    expect(await frame()).toContain("Retry webhooks");
  });
});

describe("adding the list to Rex", () => {
  const QUESTION = "Add this list to Rex";
  const initLua = () => (existsSync(rex.init) ? readFileSync(rex.init, "utf8") : null);

  it.each([
    ["click", () => click("Add y")],
    ["key", () => press("y")],
  ])("loads it from your config, which keeps the rest of its lines: %s", async (_how, add) => {
    write(rex.init, `rex.bind("cmd+d", "pane.split")\n`);
    await reopen({ addable: true });
    expect(await frame()).toContain(QUESTION);
    await add();
    expect(await frame()).toContain("Added.");
    expect(initLua()).toBe(`require("rex-prs")\nrex.bind("cmd+d", "pane.split")\n`);
    expect(readFileSync(inHome("rex/rex-prs.lua"), "utf8")).toContain("rex.action");
    expect(calls).toContainEqual(["rex", "config", "reload"]);
    await reopen({ addable: true });
    expect(await frame()).not.toContain(QUESTION);
  });

  it("asks again next time when you choose Not now", async () => {
    await reopen({ addable: true });
    await click("Not now");
    expect(await frame()).not.toContain(QUESTION);
    expect(initLua()).toBeNull();
    await reopen({ addable: true });
    expect(await frame()).toContain(QUESTION);
  });

  it("isn't offered when the list can't be added", async () => {
    await reopen({ addable: false });
    expect(await frame()).not.toContain(QUESTION);
  });

  // A folder in place of the file stops it being read, even for root.
  it("isn't offered when your config can't be read, and the list stays open and says why", async () => {
    mkdirSync(rex.init, { recursive: true });
    await reopen({ addable: true });
    expect(await frame()).toContain("Retry webhooks");
    expect(await frame()).not.toContain(QUESTION);
    const shown = (await frame()).replace(/\s/g, "");
    expect(shown).toContain(`${rex.init} can't be read (EISDIR).`.replace(/\s/g, ""));
  });

  it("leaves your config alone when Rex can't load the list's file, and says why from Rex's report", async () => {
    write(rex.init, "-- mine\n");
    rex.checkError = "rex-prs.lua:12: rex.action: expected a table, got string";
    await reopen({ addable: true });
    await click("Add y");
    const shown = (await frame()).replace(/\s/g, "");
    const said = `This list wasn't added. Rex: error ${rex.checkError}`;
    expect(shown).toContain(said.replace(/\s/g, ""));
    expect(initLua()).toBe("-- mine\n");
  });

  it("leaves your config alone when Rex can't load the change, and says why", async () => {
    write(rex.init, "-- mine\n");
    rex.error =
      "error init.lua:4: unexpected symbol, in a message that's too long for one line of a narrow pane";
    await reopen({ addable: true });
    screen.resize(80, 30);
    await click("Add y");
    expect(await frame()).toContain("This list wasn't added. Rex: error init.lua:4");
    expect(await frame()).toContain("narrow pane");
    expect(initLua()).toBe("-- mine\n");
  });

  it("keeps an init.lua that links to your dotfiles a link, with its permissions", async () => {
    const mine = inHome("dotfiles/init.lua");
    write(mine, "-- mine\n");
    chmodSync(mine, 0o600);
    mkdirSync(dirname(rex.init), { recursive: true });
    symlinkSync(mine, rex.init);
    await reopen({ addable: true });
    await click("Add y");
    expect(await frame()).toContain("Added.");
    expect(lstatSync(rex.init).isSymbolicLink()).toBe(true);
    expect(readFileSync(mine, "utf8")).toBe(`require("rex-prs")\n-- mine\n`);
    expect(statSync(mine).mode & 0o777).toBe(0o600);
  });

  // A dotfiles setup can link init.lua to a file it hasn't made yet.
  const linkToNothing = () => {
    const mine = inHome("dotfiles/init.lua");
    mkdirSync(dirname(mine), { recursive: true });
    mkdirSync(dirname(rex.init), { recursive: true });
    symlinkSync(mine, rex.init);
    return mine;
  };

  it("keeps an init.lua that links to a file not made yet a link, and makes that file", async () => {
    const mine = linkToNothing();
    await reopen({ addable: true });
    await click("Add y");
    expect(await frame()).toContain("Added.");
    expect(lstatSync(rex.init).isSymbolicLink()).toBe(true);
    expect(readFileSync(mine, "utf8")).toBe(`require("rex-prs")\n`);
  });

  it.each([
    ["by its full path", (mine: string) => mine],
    ["from its own folder", (mine: string) => relative(dirname(rex.init), mine)],
  ])(
    "keeps an init.lua that links to a file in a folder not made yet a link, and makes both: %s",
    async (_how, linkTo) => {
      const mine = inHome("dotfiles/rex/init.lua");
      mkdirSync(dirname(rex.init), { recursive: true });
      symlinkSync(linkTo(mine), rex.init);
      await reopen({ addable: true });
      await click("Add y");
      expect(await frame()).toContain("Added.");
      expect(lstatSync(rex.init).isSymbolicLink()).toBe(true);
      expect(readFileSync(mine, "utf8")).toBe(`require("rex-prs")\n`);
    },
  );

  it("leaves an init.lua that links to a file not made yet a link when Rex can't load the change", async () => {
    const mine = linkToNothing();
    rex.error = "error init.lua:1: unexpected symbol";
    await reopen({ addable: true });
    await click("Add y");
    expect(await frame()).toContain("This list wasn't added.");
    expect(lstatSync(rex.init).isSymbolicLink()).toBe(true);
    expect(existsSync(mine)).toBe(false);
  });

  it("leaves no folder behind for an init.lua that links into folders not made yet when Rex can't load the change", async () => {
    mkdirSync(dirname(rex.init), { recursive: true });
    symlinkSync(inHome("dotfiles/rex/init.lua"), rex.init);
    rex.error = "error init.lua:1: unexpected symbol";
    await reopen({ addable: true });
    await click("Add y");
    expect(await frame()).toContain("This list wasn't added.");
    expect(lstatSync(rex.init).isSymbolicLink()).toBe(true);
    expect(existsSync(inHome("dotfiles"))).toBe(false);
  });

  it("keeps an init.lua that's a hard link to your dotfiles linked", async () => {
    const mine = inHome("dotfiles/init.lua");
    write(mine, "-- mine\n");
    mkdirSync(dirname(rex.init), { recursive: true });
    linkSync(mine, rex.init);
    await reopen({ addable: true });
    await click("Add y");
    expect(await frame()).toContain("Added.");
    expect(readFileSync(mine, "utf8")).toBe(`require("rex-prs")\n-- mine\n`);
  });

  it("loads it from an init.lua you can change in a folder you can't", async () => {
    const mine = inHome("dotfiles/init.lua");
    write(mine, "-- mine\n");
    mkdirSync(dirname(rex.init), { recursive: true });
    symlinkSync(mine, rex.init);
    chmodSync(dirname(mine), 0o555);
    try {
      await reopen({ addable: true });
      await click("Add y");
      expect(await frame()).toContain("Added.");
    } finally {
      chmodSync(dirname(mine), 0o755); // so the test's folder can be deleted
    }
    expect(readFileSync(mine, "utf8")).toBe(`require("rex-prs")\n-- mine\n`);
  });

  it("leaves your config alone when it's read-only, and says so", async () => {
    write(rex.init, "-- mine\n");
    chmodSync(rex.init, 0o444);
    await reopen({ addable: true });
    await click("Add y");
    expect(await frame()).toContain("can't be changed");
    expect(initLua()).toBe("-- mine\n");
  });
});

describe("the list's file in Rex's config", () => {
  const OLD = "-- rex-prs.lua from an older version of the list\n";
  const addonLua = () => inHome("rex/rex-prs.lua");
  const asAdded = (lua: string) => {
    write(rex.init, `require("rex-prs")\n`);
    write(addonLua(), lua);
  };
  const ran = (command: string) => calls.findIndex((argv) => argv.join(" ") === command);
  // Without spaces, so a path matches wherever the screen wraps it, even at a hyphen.
  const flat = (text: string) => text.replace(/\s/g, "");
  const reloaded = () => ran("rex config reload") >= 0;

  it("is brought up to date when a newer list starts, and Rex loads the new one", async () => {
    asAdded(OLD);
    await reopen({ addable: true });
    await frame();
    expect(readFileSync(addonLua(), "utf8")).toBe(ADDON);
    const checked = ran(`rex config check --json ${addonLua()}`);
    expect(checked).toBeGreaterThanOrEqual(0);
    expect(ran("rex config reload")).toBeGreaterThan(checked);
  });

  it("is put back as it was when Rex can't load the new one, and the list says why", async () => {
    asAdded(OLD);
    rex.checkError = "rex-prs.lua:12:   unexpected symbol near 'end'";
    await reopen({ addable: true });
    expect(await frame()).toContain("rex-prs.lua in Rex's config wasn't updated.");
    expect(await frame()).toContain("Rex: rex-prs.lua:12: unexpected symbol near 'end'");
    expect(readFileSync(addonLua(), "utf8")).toBe(OLD);
    expect(reloaded()).toBe(false);
  });

  it("is put back when Rex's report finds an error in the new one, whatever Rex exits with", async () => {
    asAdded(OLD);
    const diagnostics = [{ severity: "error", message: "attempt to call a nil value" }];
    rex.checked = {
      code: 0,
      stdout: JSON.stringify({ path: addonLua(), diagnostics }),
      stderr: "",
    };
    await reopen({ addable: true });
    expect(await frame()).toContain("wasn't updated. Rex: attempt to call a nil value");
    expect(readFileSync(addonLua(), "utf8")).toBe(OLD);
    expect(reloaded()).toBe(false);
  });

  it("leaves no folder behind when it links into folders not made yet and Rex can't load the new one", async () => {
    write(rex.init, `require("rex-prs")\n`);
    symlinkSync(inHome("dotfiles/rex/rex-prs.lua"), addonLua());
    rex.checkError = "rex-prs.lua:12: unexpected symbol near 'end'";
    await reopen({ addable: true });
    expect(await frame()).toContain("rex-prs.lua in Rex's config wasn't updated.");
    expect(lstatSync(addonLua()).isSymbolicLink()).toBe(true);
    expect(existsSync(inHome("dotfiles"))).toBe(false);
  });

  it("says where in the new one Rex found the error, as Rex's report gives it", async () => {
    asAdded(OLD);
    const diagnostics = [
      { severity: "warning", source: "rex-prs.lua:3", message: "rex.set: unknown setting" },
      { severity: "error", source: "rex-prs.lua:12", message: `unknown key "zz"` },
    ];
    rex.checked = {
      code: 1,
      stdout: JSON.stringify({ path: addonLua(), diagnostics }),
      stderr: "Error: the configuration has errors\n",
    };
    await reopen({ addable: true });
    expect(await frame()).toContain(`wasn't updated. Rex: rex-prs.lua:12: unknown key "zz"`);
    expect(readFileSync(addonLua(), "utf8")).toBe(OLD);
  });

  it("says what Rex exited with when it says nothing about why it can't load the new one", async () => {
    asAdded(OLD);
    rex.checked = { code: 137, stdout: "", stderr: "" };
    await reopen({ addable: true });
    expect(await frame()).toContain("wasn't updated. Rex exited with code 137");
    expect(readFileSync(addonLua(), "utf8")).toBe(OLD);
  });

  it("says why Rex turned the new one down, and that it couldn't be put back", async () => {
    asAdded(OLD);
    rex.checkError = "rex-prs.lua:12: unexpected symbol near 'end'";
    rex.checking = () => chmodSync(addonLua(), 0o444);
    await reopen({ addable: true });
    const shown = flat(await frame());
    expect(shown).toContain(flat("Rex: rex-prs.lua:12: unexpected symbol near 'end'."));
    const putBack = `The old file couldn't be put back: ${addonLua()} can't be changed (EACCES).`;
    expect(shown).toContain(flat(putBack));
  });

  it("is put back as it was when Rex can't reload with the new one, and tried again next time", async () => {
    asAdded(OLD);
    rex.error = `error: rex-prs.lua:64: action "rex_prs" is already defined`;
    await reopen({ addable: true });
    expect(await frame()).toContain("rex-prs.lua in Rex's config wasn't updated. Rex: error:");
    expect(readFileSync(addonLua(), "utf8")).toBe(OLD);
    delete rex.error;
    await reopen({ addable: true });
    await frame();
    expect(readFileSync(addonLua(), "utf8")).toBe(ADDON);
  });

  it("says why Rex can't reload with the new one, from Rex's report, past any warning", async () => {
    asAdded(OLD);
    rex.error = [
      `warning init.lua:3: rex.set: this version of Rex does not know the setting "x", so this line has no effect`,
      `error rex-prs.lua:64: action "rex_prs" is already defined`,
    ].join("\n");
    await reopen({ addable: true });
    const shown = flat(await frame());
    expect(shown).toContain(
      flat(`wasn't updated. Rex: error rex-prs.lua:64: action "rex_prs" is already defined`),
    );
    expect(shown).not.toContain(flat("the configuration has errors"));
    expect(readFileSync(addonLua(), "utf8")).toBe(OLD);
  });

  // As a list that gives Rex a time limit does, so a reload Rex doesn't answer throws.
  it("says why Rex can't reload with the new one, even when Rex doesn't answer as the old one goes back", async () => {
    asAdded(OLD);
    rex.error = `error rex-prs.lua:64: action "rex_prs" is already defined`;
    rex.reloadsAnswered = 1;
    await reopen({ addable: true, given: giveUpAfter(5_000, run) });
    const shown = flat(await frame());
    expect(shown).toContain(
      flat(`wasn't updated. Rex: error rex-prs.lua:64: action "rex_prs" is already defined`),
    );
    expect(readFileSync(addonLua(), "utf8")).toBe(OLD);
  });

  it("says it wasn't updated until you've seen that, whatever refreshes come", async () => {
    asAdded(OLD);
    rex.checkError = "rex-prs.lua:12: unexpected symbol near 'end'";
    rex.checkHeld = Promise.withResolvers<void>();
    await reopen({ addable: true });
    github.held = Promise.withResolvers<void>();
    await press("r");
    rex.checkHeld.resolve();
    expect(await frame()).toContain("rex-prs.lua in Rex's config wasn't updated.");
    github.held.resolve(); // a refresh that ends after it
    expect(await frame()).toContain("rex-prs.lua in Rex's config wasn't updated.");
    await press("ARROW_DOWN");
    expect(await frame()).not.toContain("wasn't updated");
    expect(await frame()).toContain("Updated");
  });

  it("is saved first when it has changes the list didn't make, and the list says where", async () => {
    const changed = `${OLD}-- mine\n`;
    asAdded(changed);
    await reopen({ addable: true });
    await frame();
    expect(readFileSync(addonLua(), "utf8")).toBe(ADDON);
    expect(readFileSync(`${addonLua()}.bak`, "utf8")).toBe(changed);
    expect(flat(await frame())).toContain(
      flat(`It had changes the list didn't make, so the old one is saved as ${addonLua()}.bak.`),
    );
  });

  it("keeps the changes it saved before when you change it again, and says where the new ones are", async () => {
    const first = `${OLD}-- mine\n`;
    asAdded(first);
    await reopen({ addable: true });
    await frame();
    const again = `${ADDON}-- mine again\n`;
    write(addonLua(), again);
    await reopen({ addable: true });
    await frame();
    expect(readFileSync(addonLua(), "utf8")).toBe(ADDON);
    expect(readFileSync(`${addonLua()}.bak`, "utf8")).toBe(first);
    expect(readFileSync(`${addonLua()}.2.bak`, "utf8")).toBe(again);
    expect(flat(await frame())).toContain(flat(`so the old one is saved as ${addonLua()}.2.bak.`));
  });

  it("saves the same changes once, when an update that went wrong is tried again", async () => {
    const changed = `${OLD}-- mine\n`;
    asAdded(changed);
    rex.checkError = "rex-prs.lua:12: unexpected symbol near 'end'";
    await reopen({ addable: true });
    expect(await frame()).toContain("wasn't updated");
    delete rex.checkError;
    await reopen({ addable: true });
    await frame();
    expect(readFileSync(addonLua(), "utf8")).toBe(ADDON);
    expect(readFileSync(`${addonLua()}.bak`, "utf8")).toBe(changed);
    expect(existsSync(`${addonLua()}.2.bak`)).toBe(false);
    expect(flat(await frame())).toContain(flat(`so the old one is saved as ${addonLua()}.bak.`));
  });

  it("is replaced whole, so a list reading it at the same moment never gets half of each", async () => {
    asAdded(OLD);
    const reader = openSync(addonLua(), "r"); // another list, partway through reading it
    const start = Buffer.alloc(10);
    readSync(reader, start, 0, 10, 0);
    await reopen({ addable: true });
    await frame();
    const rest = Buffer.alloc(OLD.length + ADDON.length);
    const length = readSync(reader, rest, 0, rest.length, 10);
    closeSync(reader);
    expect(Buffer.concat([start, rest.subarray(0, length)]).toString()).toBe(OLD);
    expect(readFileSync(addonLua(), "utf8")).toBe(ADDON);
  });

  it("is brought up to date in a folder you can't write to, when the file itself can be", async () => {
    asAdded(OLD);
    write(`${addonLua()}.bak`, OLD); // its copy is there already
    chmodSync(dirname(addonLua()), 0o555);
    try {
      await reopen({ addable: true });
      await frame();
    } finally {
      chmodSync(dirname(addonLua()), 0o755); // so the test's folder can be deleted
    }
    expect(readFileSync(addonLua(), "utf8")).toBe(ADDON);
  });

  it("isn't written again when it's already this version's", async () => {
    asAdded(ADDON);
    const before = new Date("2026-01-01T00:00:00Z");
    utimesSync(addonLua(), before, before);
    await reopen({ addable: true });
    await frame();
    expect(statSync(addonLua()).mtime).toEqual(before);
    expect(reloaded()).toBe(false);
  });

  it.each([
    [
      "whether the list is added",
      () => {
        rex.configHeld = Promise.withResolvers<void>();
        return rex.configHeld;
      },
    ],
    [
      "the new one",
      () => {
        asAdded(OLD);
        rex.checkHeld = Promise.withResolvers<void>();
        return rex.checkHeld;
      },
    ],
  ])(
    "is checked before a refresh you ask for as Rex checks %s, not beside it",
    async (_what, hold) => {
      const held = hold();
      await reopen({ addable: true });
      const loads = () =>
        calls.filter(([program, verb]) => program === "gh" && verb === "api").length;
      const before = loads();
      await press("r");
      await frame();
      expect(loads()).toBe(before);
      held.resolve();
      await frame();
      expect(loads()).toBeGreaterThan(before);
    },
  );

  it.each([
    ["the list isn't added to Rex", () => write(addonLua(), OLD), true],
    ["the list runs from source", () => asAdded(OLD), false],
  ])("is left alone when %s", async (_when, arrange, addable) => {
    arrange();
    await reopen({ addable });
    await frame();
    expect(readFileSync(addonLua(), "utf8")).toBe(OLD);
    expect(reloaded()).toBe(false);
  });

  it.each([
    ["works", null],
    ["fails", "HTTP 502"],
  ])(
    "is left alone, and Rex isn't asked, when you close the list as its first load %s",
    async (_how, error) => {
      asAdded(OLD);
      github.error = error;
      github.held = Promise.withResolvers<void>();
      await reopen({ addable: true });
      screen.renderer.destroy();
      github.held.resolve();
      await settle();
      expect(readFileSync(addonLua(), "utf8")).toBe(OLD);
      expect(ran("rex config check --json")).toBe(-1);
    },
  );
});
