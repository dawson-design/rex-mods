// Runs the whole list with a pretend gh, git and rex, and uses it through the mouse and keyboard.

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
import { createTestRenderer } from "@opentui/core/testing";
import type { Run } from "./program.ts";
import { marksFile } from "./pulls/marks.ts";
import { Instant } from "./pulls/pull.ts";
import type { Follow } from "./rex/command.ts";
import type { Report } from "./rex/news.ts";
import { settingsFile } from "./settings.ts";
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
type AccountFixture = { login: string; active: boolean; state: string };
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
};
let rex: {
  init: string;
  refuses?: boolean;
  error?: string;
  agent?: string;
  signInTab?: PromiseWithResolvers<void>;
};
let tabs: TabFixture[];
let calls: (readonly string[])[];
let statuses: ProgramStatus[];
let folder: string;
let installed: string[]; // the agents on this computer
let screen: Awaited<ReturnType<typeof createTestRenderer>>;
let emit: (event: object) => void;

const run: Run = async (argv) => {
  calls.push(argv);
  const command = argv.join(" ");
  const ok = (stdout: string) => ({ code: 0, stdout, stderr: "" });
  if (github.error && argv[1] === "api") return { code: 1, stdout: "", stderr: github.error };
  if (command.includes("opened: search"))
    return ok(
      JSON.stringify({ data: { viewer: { login: "alex" }, opened: { nodes: github.opened } } }),
    );
  if (command.includes("review: search"))
    return ok(
      JSON.stringify({ data: { viewer: { login: "alex" }, review: { nodes: github.review } } }),
    );
  if (command.startsWith("gh pr view"))
    return ok(JSON.stringify({ baseRefName: "main", headRefName: "retries" }));
  if (command.includes("remote get-url origin"))
    return ok(`git@${HOST}:acme/${argv[2]?.split("/").pop()}.git\n`);
  if (command.startsWith("gh auth status")) return ok(JSON.stringify({ hosts: github.accounts }));
  if (command.startsWith("rex config check --json")) return ok(JSON.stringify({ path: rex.init }));
  if (command.startsWith("rex open") && rex.refuses)
    return { code: 1, stdout: "", stderr: "Rex.app is not accepting actions." };
  if (command.startsWith("rex config reload") && rex.error)
    return { code: 1, stdout: "", stderr: rex.error };
  if (command.startsWith("rex window new Sign in"))
    return ok(JSON.stringify({ window_id: "window:9" }));
  if (command === "rex wait window:9") await rex.signInTab?.promise;
  if (command.endsWith("program_status"))
    return ok(
      JSON.stringify({
        records: rex.agent ? [{ state: rex.agent }] : [],
      }),
    );
  if (command.startsWith("rex window ls")) return ok(JSON.stringify({ windows: tabs }));
  return ok("");
};

const follow: Follow = (onLine) => {
  emit = (event) => onLine(JSON.stringify({ type: "session_event", payload: { event } }));
  return () => {};
};
const reviewTab = {
  window_id: "window:7",
  label: "Review api#12",
  layers: [{ blocks: [{ block_id: "block:7" }] }],
};

const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
const inHome = (path: string) => join(folder, path);
const marksPath = (host: string) => inHome(`.local/state/github-prs/${host}.json`);

async function open({ addable = false } = {}) {
  screen = await createTestRenderer({ width: 124, height: 30 });
  const file = settingsFile(inHome(".config/github-prs/settings.json"), folder);
  const loaded = file.load();
  if (!loaded.ok) throw new Error(loaded.error);
  const report: Report = (status) => {
    statuses.push(status);
  };
  await start({
    renderer: screen.renderer,
    settings: loaded.settings,
    save: file.save,
    home: folder,
    which: (program) => (installed.includes(program) ? `/bin/${program}` : null),
    addable,
    run,
    follow,
    report,
  });
  await settle();
}
async function reopen(options?: { addable: boolean }) {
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
  installed = ["claude"];
  folder = mkdtempSync(join(tmpdir(), "github-prs-"));
  rex = { init: inHome("rex/init.lua") };
  write(
    inHome(".config/github-prs/settings.json"),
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

const ROW_HIGHLIGHT = "19,35,58";
const highlighted = (y: number) =>
  screen
    .captureSpans()
    .lines[y]?.spans.some((span) => span.bg.toInts().slice(0, 3).join() === ROW_HIGHLIGHT);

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

  it("scroll with the wheel", async () => {
    github.review = Array.from({ length: 20 }, (_, i) => pr("api", i + 1, `Change ${i + 1}.`));
    await click("Refresh");
    expect(await frame()).not.toContain("Change 12.");
    for (let i = 0; i < 25; i++) await screen.mockMouse.scroll(20, 12, "down");
    expect(await frame()).toContain("Change 12.");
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
    expect(before).toEqual(expect.arrayContaining([y - 2, y + 2]));
    await point("web #59");
    expect(await dividers()).toEqual(before);
    expect([y - 2, y - 1, y, y + 1, y + 2, y + 3].map(highlighted)).toEqual([
      false,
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

describe("an agent", () => {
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
      "Review api#12",
      "--cwd",
      "/src/api",
      "--shell=none",
      "--env",
      "PATH",
      "--",
      "/bin/claude",
    ]);
    expect(call).toHaveLength(12);
    expect(call[11]).toContain("> Retry $(touch /tmp/owned) webhooks");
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
    expect(rexCall("new")?.[3]).toBe("Review api#12");
  });

  it("is returned to when its tab is already open", async () => {
    tabs = [reviewTab];
    installed = []; // it was started from somewhere else
    emit({ type: "session_view_changed", payload: {} });
    expect(await frame()).toContain("Resume");
    await point("api #12");
    await click("Resume");
    await frame();
    expect(rexCall("focus")).toEqual(["rex", "window", "focus", "window:7"]);
    expect(rexCall("new")).toBeUndefined();
  });

  describe("in its tab", () => {
    const step = async (state: string) => {
      rex.agent = state;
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
      expect(await step("working")).toContain("Agent working");
      expect(await step("blocked")).toContain("Agent needs you");
      await point("api #12");
      expect(await step("done")).toContain("Agent done");
      expect(await step("error")).toContain("Agent failed");
    });

    it("isn't looked up again for each step it takes", async () => {
      await step("working");
      const before = calls.length;
      await step("working");
      expect(calls).toHaveLength(before);
    });
  });

  it("revises a PR you opened once it has feedback, and makes its own worktree", async () => {
    await click("My PRs");
    const [, y] = await find("docs #30");
    expect((await frame()).split("\n")[y]).not.toContain("Revise");
    await point("api #20");
    await click("Revise  ");
    await frame();
    expect(rexCall("new")?.slice(3, 6)).toEqual(["Revise api#20", "--cwd", "/src/api"]);
    expect(rexCall("new")?.at(-1)).toContain("the PR's branch, retries,");
    expect(calls.filter((argv) => argv[0] === "git" && argv.includes("worktree"))).toEqual([]);
  });
});

describe("which agent", () => {
  const review = async () => {
    await point("api #12");
    await click("Review  ");
    await frame();
  };
  const started = () => rexCall("new")?.slice(10, -1);

  it.each([
    ["codex", ["/bin/codex"]],
    ["copilot", ["/bin/copilot", "-i"]],
    ["gemini", ["/bin/gemini", "-i"]],
    ["opencode", ["/bin/opencode", "--prompt"]],
    ["pi", ["/bin/pi"]],
  ])("is the one you have installed: %s", async (program, command) => {
    installed = [program];
    await review();
    expect(started()).toEqual(command);
  });

  it.each([
    ["click", () => click("Copilot 2")],
    ["key", () => press("2")],
  ])("is asked for each PR when you have several: %s", async (_how, answer) => {
    installed = ["codex", "copilot"];
    await review();
    expect(await frame()).toContain("Review api#12 with which agent?");
    expect(started()).toBeUndefined();
    await answer();
    expect(await frame()).not.toContain("which agent?");
    expect(started()).toEqual(["/bin/copilot", "-i"]);
    calls = [];
    await point("web #59");
    await click("Review  ");
    expect(await frame()).toContain("Review web#59 with which agent?");
    await click("Codex 1");
    await frame();
    expect(started()).toEqual(["/bin/codex"]);
  });

  it.each([
    ["click", () => click("Settings"), () => click("✓ Codex"), () => click("Done")],
    ["key", () => press(","), () => press("1"), () => press("ESCAPE")],
  ])("starts with one click once you select just one: %s", async (_how, show, deselect, done) => {
    installed = ["codex", "copilot"];
    await show();
    await deselect();
    expect(await frame()).not.toContain("✓ Codex");
    await done();
    await Bun.sleep(30); // a lone escape is only known once nothing follows it
    expect(await frame()).not.toContain("✓ Copilot");
    installed.push("pi"); // one you install later isn't selected
    await reopen();
    await review();
    expect(started()).toEqual(["/bin/copilot", "-i"]);
  });

  it("stays selected when it's the last one", async () => {
    installed = ["codex", "copilot"];
    await click("Settings");
    await click("✓ Codex");
    await click("✓ Copilot");
    expect(await frame()).toContain("✓ Copilot");
  });

  it("isn't started when you cancel", async () => {
    installed = ["codex", "copilot"];
    await review();
    await click("Cancel");
    expect(await frame()).not.toContain("which agent?");
    expect(started()).toBeUndefined();
  });

  it("can be any command you add to your settings", async () => {
    installed = ["my-agent"];
    const settings = {
      host: HOST,
      checkouts: ["/src"],
      agents: [{ command: ["my-agent", "--ask"] }],
    };
    write(inHome(".config/github-prs/settings.json"), JSON.stringify(settings));
    await reopen();
    await review();
    expect(started()).toEqual(["/bin/my-agent", "--ask"]);
  });

  it("is missing when none is installed, and the list says so", async () => {
    installed = [];
    await review();
    expect(await frame()).toContain("No coding agent was found.");
    expect(started()).toBeUndefined();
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
    expect(rexCall("new")?.[3]).toBe("Review infra#70");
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
    expect(calls).toContainEqual([
      "rex",
      "window",
      "new",
      "Sign in to GitHub",
      "--interactive",
      "--json",
      "--",
      "gh",
      "auth",
      "login",
    ]);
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
    expect(initLua()).toBe(`require("github-prs")\nrex.bind("cmd+d", "pane.split")\n`);
    expect(readFileSync(inHome("rex/github-prs.lua"), "utf8")).toContain("rex.action");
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

  it("leaves your config alone when it's read-only, and says so", async () => {
    write(rex.init, "-- mine\n");
    chmodSync(rex.init, 0o444);
    await reopen({ addable: true });
    await click("Add y");
    expect(await frame()).toContain("can't be changed");
    expect(initLua()).toBe("-- mine\n");
  });
});
