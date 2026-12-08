// Tests the bots' robots in screen/robots: that every drawing fits the window it's drawn in.

import { describe, expect, it } from "bun:test";
import { EMOJI, LOOKS, ROBOTS } from "./screen/robots/crew.ts";
import { clockFace, colorFor, drawFrame } from "./screen/robots/draw.ts";
import type { Crew } from "./screen/robots/robot.ts";
import { FACE_COLUMNS, type Line, type Look, ROBOT } from "./screen/robots/robot.ts";

// How many terminal cells a line takes, as a terminal counts them.
const width = (line: Line) => Bun.stringWidth(line.map((run) => run.text).join(""));

describe("the drawings", () => {
  const frames = Object.entries(LOOKS).flatMap(([look, animation]) =>
    animation.map((frame, i) => [`${look} ${i}`, frame] as const),
  );

  it.each(frames)("%s fits its window", (_, frame) => {
    if (frame.face !== "emoji") expect(width(frame.face)).toBe(FACE_COLUMNS);
    if (frame.top) expect(width(frame.top)).toBe(ROBOT.columns);
    if (frame.bottom) expect(width(frame.bottom)).toBe(ROBOT.columns);
  });

  it.each(frames)("%s shows for a while", (_, frame) => {
    expect(frame.ms).toBeGreaterThan(0);
  });

  it.each(Object.entries(ROBOTS))(
    "%s's antennas are on its top edge, not its corners",
    (_, robot) => {
      for (const at of robot.antennas) expect(at >= 1 && at <= FACE_COLUMNS).toBe(true);
    },
  );

  it("gives each look the frames drawn for it", () => {
    const counts = Object.fromEntries(
      Object.entries(LOOKS).map(([look, animation]) => [look, animation.length]),
    ) as Record<Look, number>;
    expect(counts).toEqual({ idle: 2, working: 16, waiting: 4, broken: 4, notStarted: 2 });
  });
});

describe("a drawn frame", () => {
  const drawn = Object.entries(ROBOTS).flatMap(([crew, robot]) =>
    Object.entries(LOOKS).flatMap(([look, animation]) =>
      animation.map((frame, i) => {
        const emoji = look === "working" ? "" : EMOJI[look as Exclude<Look, "working">];
        return [`${crew} ${look} ${i}`, drawFrame(robot, frame, emoji)] as const;
      }),
    ),
  );

  it.each(drawn)("%s is a window of whole lines", (_, lines) => {
    expect(lines.map(width)).toEqual([ROBOT.columns, ROBOT.columns, ROBOT.columns]);
  });

  it("joins each robot's antennas into its top edge, plain or dashed", () => {
    const top = (crew: Crew, look: Look) =>
      drawFrame(ROBOTS[crew], LOOKS[look][0], "💤")[0]
        .map((run) => run.text)
        .join("");
    expect(top("lookout", "working")).toBe("╭─┴────╮");
    expect(top("bell", "working")).toBe("╭────┴─╮");
    expect(top("haul", "working")).toBe("╭─┴──┴─╮");
    expect(top("runner", "working")).toBe("╭──┴┴──╮");
    expect(top("patch", "working")).toBe("╭──────╮");
    expect(top("haul", "notStarted")).toBe("╭┄┴┄┄┴┄╮");
  });
});

describe("the emoji", () => {
  it.each(Object.entries(EMOJI))("%s's %s is two cells wide", (_, emoji) => {
    expect(Bun.stringWidth(emoji)).toBe(2);
  });

  it("shows none while working, only the motion", () => {
    expect(LOOKS.working.some((frame) => frame.face === "emoji")).toBe(false);
  });
});

describe("a robot's color", () => {
  it("is the one its file chooses", () => {
    expect(colorFor("check-github.md", "violet")).toBe("violet");
  });

  it("is picked from the file's name when it chooses auto, the same each time", () => {
    const names = Array.from({ length: 60 }, (_, i) => `bot-${i}.md`);
    const picked = names.map((name) => colorFor(name, "auto"));
    expect(names.map((name) => colorFor(name, "auto"))).toEqual(picked);
    expect(new Set(picked)).toEqual(
      new Set(["orange", "pink", "violet", "blue", "green", "yellow"]),
    );
  });
});

describe("an idle robot's clock", () => {
  const at = (hours: number, minutes: number) => new Date(2027, 0, 4, hours, minutes);

  it.each([
    [9, 0, "🕘"],
    [13, 30, "🕜"],
    [8, 50, "🕘"],
    [8, 45, "🕘"],
    [11, 20, "🕦"],
    [12, 10, "🕛"],
    [0, 0, "🕛"],
    [23, 50, "🕛"],
    [0, 30, "🕧"],
  ])("shows %i:%i as %s, the nearest half hour", (hours, minutes, face) => {
    expect(clockFace(at(hours, minutes))).toBe(face);
  });

  it("is a face a terminal draws two cells wide, at every half hour", () => {
    for (let h = 0; h < 24; h++)
      for (const m of [0, 30]) expect(Bun.stringWidth(clockFace(at(h, m)))).toBe(2);
  });
});
