import { describe, expect, it } from "bun:test";
import { DEFAULT_AGENT } from "../shared/agents/agents.ts";
import type { BotFile } from "./bot.ts";
import { dueBot, keepOpenTabs, Runs, recordRun, recordTab, trackRuns } from "./schedule.ts";

const bot = (name: string, schedule = "0 9 * * 1-5") =>
  ({
    file: `${name.toLowerCase()}.md`,
    ok: true,
    bot: {
      name,
      schedule,
      folder: "/work",
      agent: DEFAULT_AGENT,
      tab: "new",
      color: "auto",
      prompt: "Check my inbox.",
    },
  }) as const;
const inbox = bot("Inbox");
const triage = bot("Triage");
const broken: BotFile = { file: inbox.file, ok: false, error: "The bot needs a prompt." };

// December 2026: the 3rd is a Thursday.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute);
const ranOn = (day: number, ...bots: (typeof inbox)[]) =>
  bots.reduce((runs, { file }) => recordRun(runs, file, at(day, 9)), trackRuns(bots, {}, at(1, 0)));

describe("starting bots", () => {
  it("starts a bot at its scheduled time and not before", () => {
    const runs = ranOn(3, inbox);
    expect(dueBot([inbox], runs, at(4, 8, 59))).toBeNull();
    expect(dueBot([inbox], runs, at(4, 9))).toBe(inbox);
  });

  it("starts a bot once after it missed several scheduled times", () => {
    const runs = ranOn(3, inbox);
    const reopened = at(9, 14);
    expect(dueBot([inbox], runs, reopened)).toBe(inbox);
    expect(dueBot([inbox], recordRun(runs, inbox.file, reopened), reopened)).toBeNull();
  });

  it("doesn't start a bot again within a minute of starting it", () => {
    const everyMinute = bot("Inbox", "* * * * *");
    const runs = recordRun(trackRuns([everyMinute], {}, at(3, 8)), everyMinute.file, at(3, 9));
    expect(dueBot([everyMinute], runs, new Date(at(3, 9).getTime() + 59_000))).toBeNull();
    expect(dueBot([everyMinute], runs, at(3, 9, 1))).toBe(everyMinute);
  });

  it("starts other bots while one has a mistake in its file", () => {
    expect(dueBot([broken, triage], ranOn(3, inbox, triage), at(4, 9))).toBe(triage);
  });
});

describe("new and edited bots", () => {
  it("waits for a new bot's next scheduled time", () => {
    const runs = trackRuns([inbox], {}, at(3, 15));
    expect(dueBot([inbox], runs, at(3, 15))).toBeNull();
    expect(dueBot([inbox], runs, at(4, 9))).toBe(inbox);
  });

  it("waits for an edited schedule's next time, and remembers the last run", () => {
    const edited = bot("Inbox", "0 14 * * *");
    const runs = trackRuns([edited], ranOn(3, inbox), at(3, 15));
    expect(dueBot([edited], runs, at(3, 15))).toBeNull();
    expect(dueBot([edited], runs, at(4, 14))).toBe(edited);
    expect(runs[inbox.file]?.lastRun).toBe(at(3, 9).toISOString());
  });

  it("doesn't skip a run because the file had a mistake for a while", () => {
    const whileBroken = trackRuns([broken], ranOn(3, inbox), at(4, 8));
    const fixed = trackRuns([inbox], whileBroken, at(4, 10));
    expect(dueBot([inbox], fixed, at(4, 10))).toBe(inbox);
  });

  it("forgets a removed bot", () => {
    expect(trackRuns([triage], ranOn(3, inbox, triage), at(4, 9))).toEqual(ranOn(3, triage));
  });
});

describe("the tabs a bot's runs opened", () => {
  it("records each tab once, oldest first", () => {
    const runs = recordTab(recordTab(ranOn(3, inbox), inbox.file, "w1"), inbox.file, "w2");
    expect(recordTab(runs, inbox.file, "w1")[inbox.file]?.tabs).toEqual(["w1", "w2"]);
  });

  it("forgets the tabs that have closed", () => {
    const runs = recordTab(recordTab(ranOn(3, inbox), inbox.file, "w1"), inbox.file, "w2");
    expect(keepOpenTabs(runs, inbox.file, ["w2", "other"])[inbox.file]?.tabs).toEqual(["w2"]);
  });

  it("keeps a bot's tabs when its schedule is edited", () => {
    const runs = recordTab(ranOn(3, inbox), inbox.file, "w1");
    const edited = trackRuns([bot("Inbox", "0 14 * * *")], runs, at(3, 15));
    expect(edited[inbox.file]?.tabs).toEqual(["w1"]);
  });

  it("keeps what a newer version saved that this one doesn't know, through each change", () => {
    const saved = Runs.parse({
      "inbox.md": { ...ranOn(3, inbox)[inbox.file], later: { kept: true } },
    });
    const changed = [
      recordRun(saved, inbox.file, at(4, 9)),
      recordTab(saved, inbox.file, "w1"),
      keepOpenTabs(saved, inbox.file, []),
      trackRuns([bot("Inbox", "0 14 * * *")], saved, at(4, 10)), // its schedule is edited
    ];
    for (const runs of changed)
      expect(JSON.parse(JSON.stringify(runs))["inbox.md"].later).toEqual({ kept: true });
  });

  it("reads runs saved before tabs were recorded as having none", () => {
    const saved = {
      "inbox.md": { schedule: "0 9 * * 1-5", since: at(3, 9).toISOString(), lastRun: null },
    };
    expect(Runs.parse(saved)["inbox.md"]?.tabs).toEqual([]);
  });
});
