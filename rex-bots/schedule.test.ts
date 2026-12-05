import { describe, expect, it } from "bun:test";
import type { BotFile } from "./bot.ts";
import { dueBot, recordRun, trackRuns } from "./schedule.ts";

const bot = (name: string, schedule = "0 9 * * 1-5") =>
  ({
    file: `${name.toLowerCase()}.md`,
    ok: true,
    bot: { name, schedule, folder: "/work", prompt: "Check my inbox." },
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
    expect(dueBot([inbox], runs, [], at(4, 8, 59))).toBeNull();
    expect(dueBot([inbox], runs, [], at(4, 9))).toBe(inbox);
  });

  it("starts a bot once after it missed several scheduled times", () => {
    const runs = ranOn(3, inbox);
    const reopened = at(9, 14);
    expect(dueBot([inbox], runs, [], reopened)).toBe(inbox);
    expect(dueBot([inbox], recordRun(runs, inbox.file, reopened), [], reopened)).toBeNull();
  });

  it("waits until the bot's last run has finished", () => {
    const runs = ranOn(3, inbox);
    expect(dueBot([inbox], runs, ["Inbox"], at(4, 9))).toBeNull();
    expect(dueBot([inbox], runs, [], at(4, 11))).toBe(inbox);
  });

  it("starts other bots while one is busy", () => {
    const bots = [inbox, triage];
    expect(dueBot(bots, ranOn(3, ...bots), ["Inbox"], at(4, 9))).toBe(triage);
  });

  it("starts other bots while one has a mistake in its file", () => {
    expect(dueBot([broken, triage], ranOn(3, inbox, triage), [], at(4, 9))).toBe(triage);
  });
});

describe("new and edited bots", () => {
  it("waits for a new bot's next scheduled time", () => {
    const runs = trackRuns([inbox], {}, at(3, 15));
    expect(dueBot([inbox], runs, [], at(3, 15))).toBeNull();
    expect(dueBot([inbox], runs, [], at(4, 9))).toBe(inbox);
  });

  it("waits for an edited schedule's next time, and remembers the last run", () => {
    const edited = bot("Inbox", "0 14 * * *");
    const runs = trackRuns([edited], ranOn(3, inbox), at(3, 15));
    expect(dueBot([edited], runs, [], at(3, 15))).toBeNull();
    expect(dueBot([edited], runs, [], at(4, 14))).toBe(edited);
    expect(runs[inbox.file]?.lastRun).toBe(at(3, 9).toISOString());
  });

  it("doesn't skip a run because the file had a mistake for a while", () => {
    const whileBroken = trackRuns([broken], ranOn(3, inbox), at(4, 8));
    const fixed = trackRuns([inbox], whileBroken, at(4, 10));
    expect(dueBot([inbox], fixed, [], at(4, 10))).toBe(inbox);
  });

  it("forgets a removed bot", () => {
    expect(trackRuns([triage], ranOn(3, inbox, triage), at(4, 9))).toEqual(ranOn(3, triage));
  });
});
