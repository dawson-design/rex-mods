// The drawings: each robot's antennas, and the frames of each look, from the canvas the person
// chose (Direction C, "Terminal faces"), with an emoji that takes the eyes' place in each look but
// working. robot.ts says what each part means; draw.ts puts them together.

import {
  type Animation,
  type Crew,
  FACE_COLUMNS,
  type Frame,
  type Ink,
  type Line,
  type Look,
  type Robot,
  type Run,
} from "./robot.ts";

/** Where each robot's antennas are. */
export const ROBOTS: Readonly<Record<Crew, Robot>> = {
  lookout: { antennas: [2] },
  bell: { antennas: [5] },
  haul: { antennas: [2, 5] },
  runner: { antennas: [3, 4] },
  patch: { antennas: [] },
};

// A face of two eyes, `at` cells in from the left of the face, the rest spaces.
const eyes = (eye: string, ink: Ink = "text", at = 1): Line => [
  { text: `${" ".repeat(at)}${eye}  ${eye}${" ".repeat(FACE_COLUMNS - 4 - at)}`, ink },
];
/**
 * The emoji each look but working shows in the eyes' place, so a robot that's resting or stuck is
 * steady and easy to spot; working shows only its motion. Idle's alarm clock stands in only when
 * the list doesn't know the bot's next run, which otherwise shows as a clock face. Each is one a
 * terminal draws two cells wide, without a variation selector, which some terminals count as one
 * cell, and each reads on a dark background as well as a light one.
 */
export const EMOJI: Readonly<Record<Exclude<Look, "working">, string>> = {
  idle: "⏰",
  waiting: "🔔",
  broken: "❌",
  notStarted: "⛔",
};

// Working: the eyes dart, and a light two cells long runs along the bottom edge.
const LIGHT = 2;
const GLANCES = [1, 0, 0, 1, 2, 2, 1, 1];
function working(step: number): Frame {
  const at = step % (FACE_COLUMNS - LIGHT + 1);
  const track = Array.from(
    { length: FACE_COLUMNS },
    (_, i): Run =>
      i >= at && i < at + LIGHT
        ? { text: "━", ink: "self", bold: true }
        : { text: "─", ink: "muted" },
  );
  return {
    face: eyes("•", "text", GLANCES[step % GLANCES.length]),
    edge: "self",
    bottom: [{ text: "╰", ink: "self" }, ...track, { text: "╯", ink: "self" }],
    ms: 110,
  };
}

// Broken: gaps in the top and bottom edges, which take the antennas with them, and sometimes a
// spark in the gap.
const brokenTop = (gap: Run): Line => [
  { text: "╭─╴", ink: "self" },
  gap,
  { text: "╶─╮", ink: "self" },
];
const BROKEN_BOTTOM: Line = [{ text: "╰─╴╶───╯", ink: "self" }];
const broken = (face: Frame["face"], gap: Run, ms: number): Frame => ({
  face,
  edge: "self",
  top: brokenTop(gap),
  bottom: BROKEN_BOTTOM,
  ms,
});

/**
 * The frames of each look; a frame whose face is "emoji" shows the look's one from EMOJI. Idle
 * rests in a dim, dotted frame with its emoji; working glances about; waiting blinks its frame;
 * broken has X eyes and sparks; notStarted is switched off, dim and dotted too, with dotted eyes.
 */
export const LOOKS: Readonly<Record<Look, Animation>> = {
  idle: [
    { face: "emoji", edge: "dim", dashed: true, ms: 8000 },
    { face: "emoji", edge: "dim", dashed: true, ms: 8000 },
  ],
  working: [working(0), ...Array.from({ length: 15 }, (_, i) => working(i + 1))],
  waiting: [
    { face: eyes("°"), edge: "self", ms: 450 },
    { face: "emoji", edge: "self", ms: 450 },
    { face: eyes("°"), edge: "muted", ms: 450 },
    { face: "emoji", edge: "muted", ms: 450 },
  ],
  broken: [
    broken(eyes("×"), { text: "  ", ink: "self" }, 1400),
    broken(eyes("×"), { text: "**", ink: "self", bold: true }, 120),
    broken(eyes("×"), { text: "  ", ink: "self" }, 1400),
    broken("emoji", { text: "  ", ink: "self" }, 600),
  ],
  notStarted: [
    { face: eyes("·", "muted"), edge: "dim", dashed: true, ms: 1800 },
    { face: "emoji", edge: "dim", dashed: true, ms: 900 },
  ],
};
