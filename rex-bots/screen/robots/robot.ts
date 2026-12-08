// What a bot's robot is made of: a tiny terminal window drawn in text, three lines tall, whose
// face and frame show what the bot is doing. crew.ts holds the drawings and draw.ts puts a frame
// together; nothing here reads the terminal or the clock.

/** The five robots of the crew. Each bot gets one, picked from its file's name. */
export type Crew = "lookout" | "bell" | "haul" | "runner" | "patch";

/**
 * What a bot's robot shows, from what the list knows about the bot:
 * - idle: nothing is happening;
 * - working: Claude is working in the bot's latest run (Doing "working" in check.ts);
 * - waiting: Claude is waiting for the person (Doing "blocked");
 * - broken: the bot's file has a mistake;
 * - notStarted: the bot didn't start (whyNotStarted in check.ts).
 */
export type Look = "idle" | "working" | "waiting" | "broken" | "notStarted";

/**
 * The colors a robot is drawn in: the theme's text and muted colors; self, the robot's own color,
 * which tells it from the others and says nothing about what it's doing; and dim, its color faded
 * halfway into the background, for a robot that's resting or switched off.
 */
export type Ink = "text" | "muted" | "self" | "dim";

/** Some characters drawn in one ink, in bold or not. */
export type Run = Readonly<{ text: string; ink: Ink; bold?: boolean }>;

/** A line of a robot, as the runs it's drawn in, left to right. */
export type Line = readonly Run[];

/**
 * How many terminal cells a robot takes: a window ROBOT.columns wide and three lines tall. The
 * width is even so that a two-cell emoji, which takes the eyes' place, sits in the middle.
 */
export const ROBOT = { columns: 8, rows: 3 } as const;

/** How many columns the face inside the window takes: all of the window but its two sides. */
export const FACE_COLUMNS = ROBOT.columns - 2;

/**
 * What tells one robot from another, besides its color: where its antennas join its window's top
 * edge, as columns from the window's left corner, 1 to ROBOT.columns - 2. Patch has none.
 */
export type Robot = Readonly<{ antennas: readonly number[] }>;

/**
 * One frame of a look, as the parts of the window that change. draw.ts draws the rest: the edge
 * in `edge`, with the robot's antennas on top.
 */
export type Frame = Readonly<{
  /**
   * The middle line, inside the window's sides: FACE_COLUMNS characters, or "emoji" for the look's
   * next emoji, two cells wide, in the eyes' place.
   */
  face: Line | "emoji";
  /** The ink of the window's edge. */
  edge: Ink;
  /** Whether the edge is dashed, as a window switched off. */
  dashed?: boolean;
  /** Drawn in place of the top line, antennas and all: ROBOT.columns characters. */
  top?: Line;
  /** Drawn in place of the bottom line: ROBOT.columns characters. */
  bottom?: Line;
  /** How long the frame shows, in milliseconds. */
  ms: number;
}>;

/**
 * The frames a look steps through, in order, round and round. One frame is a still robot, which
 * asks for no timer.
 */
export type Animation = readonly [Frame, ...Frame[]];
