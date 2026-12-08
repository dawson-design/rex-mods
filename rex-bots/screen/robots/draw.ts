// Puts a robot's frame together from the drawings in crew.ts: the window's edge, the robot's antennas
// and the frame's face. Also picks which robot a bot gets, and its color. Robot.tsx shows the lines;
// nothing here reads the terminal or the clock.

import { BOT_COLORS, type BotColor } from "../../bot.ts";
import { ROBOTS } from "./crew.ts";
import { type Crew, FACE_COLUMNS, type Frame, type Line, type Robot, type Run } from "./robot.ts";

const CREW: readonly Crew[] = ["lookout", "bell", "haul", "runner", "patch"];

/**
 * The robot a bot gets, picked from its file's name, so the same bot always gets the same one.
 * @param file the bot's file name, such as "check-github.md".
 * @returns one of the five robots.
 */
export function crewFor(file: string): Crew {
  return CREW[hash(file) % CREW.length] as Crew;
}

/**
 * The color a bot's robot is: the one its file chooses, or one picked from its file's name, so
 * the same bot always gets the same one.
 * @param file the bot's file name, such as "check-github.md".
 * @param chosen the bot's color setting, or auto for a file that doesn't choose, or can't be read.
 */
export function colorFor(file: string, chosen: BotColor | "auto"): BotColor {
  // Bits the robot isn't picked from, so a robot comes in every color.
  return chosen === "auto"
    ? (BOT_COLORS[(hash(file) >>> 8) % BOT_COLORS.length] as BotColor)
    : chosen;
}

// FNV-1a: small, and spreads names that differ by a letter.
function hash(text: string) {
  let hash = 0x811c9dc5;
  for (const char of text) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  return hash >>> 0;
}

// The clock faces: twelve o'clock is the last of each dozen.
const ON_THE_HOUR = 0x1f550;
const HALF_PAST = 0x1f55c;

/**
 * The clock face emoji nearest a time of day, to the half hour: 🕘 for 9:00 or 8:50, 🕜 for 13:30.
 * @param time when, in the computer's own time zone.
 */
export function clockFace(time: Date): string {
  const halfHours = Math.round((time.getHours() * 60 + time.getMinutes()) / 30);
  const hour = Math.floor(halfHours / 2) % 12 || 12;
  return String.fromCodePoint((halfHours % 2 ? HALF_PAST : ON_THE_HOUR) + hour - 1);
}

/**
 * The three lines a robot shows in one frame: the top edge with its antennas, the face between the
 * window's sides, and the bottom edge, each replaced where the frame gives its own. A dashed frame
 * draws the edge dashed.
 * @param emoji what a frame whose face is "emoji" shows: the look's from EMOJI, or a clock face.
 * @returns the top, middle and bottom lines, each ROBOT.columns cells wide.
 */
export function drawFrame(robot: Robot, frame: Frame, emoji: string): readonly [Line, Line, Line] {
  const edge = (text: string): Run => ({ text, ink: frame.edge });
  const [across, side] = frame.dashed ? ["┄", "┆"] : ["─", "│"];
  const span = Array.from({ length: FACE_COLUMNS }, (_, i) =>
    robot.antennas.includes(i + 1) ? "┴" : across,
  ).join("");
  const top = frame.top ?? [edge(`╭${span}╮`)];
  const face: Line = frame.face === "emoji" ? [{ text: `  ${emoji}  `, ink: "text" }] : frame.face;
  const bottom = frame.bottom ?? [edge(`╰${across.repeat(FACE_COLUMNS)}╯`)];
  return [top, [edge(side), ...face, edge(side)], bottom];
}

/** The robot drawn for a crew member, by name. */
export const robotOf = (crew: Crew): Robot => ROBOTS[crew];
