// Tests the screen's colors, worked out in shared/screen/theme.ts from a terminal's, which both
// mods use. They're here because CI runs each mod's tests, and shared/ has none of its own.

import { describe, expect, it } from "bun:test";
import type { TerminalColors } from "@opentui/core";
import { contrast, type Theme, themeFrom } from "../shared/screen/theme.ts";

// What a terminal says its colors are: its background, text, and 16-color palette, of which only
// red, green, yellow, blue and magenta are used.
function terminal(background: string, text: string, palette: readonly string[]): TerminalColors {
  return {
    palette: [...palette],
    defaultForeground: text,
    defaultBackground: background,
    cursorColor: null,
    mouseForeground: null,
    mouseBackground: null,
    tekForeground: null,
    tekBackground: null,
    highlightBackground: null,
    highlightForeground: null,
  };
}

// Black, then red, green, yellow, blue, magenta.
const DRACULA = terminal("#282a36", "#f8f8f2", [
  "#21222c",
  "#ff5555",
  "#50fa7b",
  "#f1fa8c",
  "#bd93f9",
  "#ff79c6",
]);
const SOLARIZED_LIGHT = terminal("#fdf6e3", "#657b83", [
  "#073642",
  "#dc322f",
  "#859900",
  "#b58900",
  "#268bd2",
  "#d33682",
]);
// xterm's own colors, whose blue is hard to read on its black.
const XTERM = terminal("#000000", "#e5e5e5", [
  "#000000",
  "#cd0000",
  "#00cd00",
  "#cdcd00",
  "#0000ee",
  "#cd00cd",
]);
// Text that barely stands out, as some themes have.
const LOW_CONTRAST = terminal("#2b2b2b", "#7a7a7a", [
  "#1f1f1f",
  "#5c3a3a",
  "#3a5c3a",
  "#5c5c3a",
  "#3a3a5c",
  "#5c3a5c",
]);

const TEXT: readonly (keyof Theme)[] = ["seen", "muted"];
const MARKS: readonly (keyof Theme)[] = [
  "accent",
  "bot",
  "bad",
  "warn",
  "good",
  "orange",
  "pink",
  "violet",
];

describe("a theme from the terminal's colors", () => {
  it("uses a theme's own colors when they already read well", () => {
    const theme = themeFrom(DRACULA, "dark");
    expect(theme).toMatchObject({
      text: "#f8f8f2",
      accent: "#bd93f9",
      bot: "#ff79c6",
      bad: "#ff5555",
      warn: "#f1fa8c",
      good: "#50fa7b",
    });
  });

  it("keeps the screen's own background, so the terminal's shows", () => {
    expect(themeFrom(DRACULA, "dark").background).toBe("transparent");
  });

  it.each([
    ["dark", DRACULA, "dark"],
    ["light", SOLARIZED_LIGHT, "light"],
    ["poor-contrast", XTERM, "dark"],
    ["low-contrast", LOW_CONTRAST, "dark"],
  ] as const)("keeps text and marks readable on a %s theme", (_kind, colors, mode) => {
    const theme = themeFrom(colors, mode);
    const background = colors.defaultBackground ?? "";
    // Muted text and the accent are drawn on a selected button's fill too, the line color.
    const onButtons = ["seen", "muted", "accent"];
    // The least contrast a color has against the fills the part is drawn on.
    const onFills = (part: keyof Theme, color = theme[part]) => {
      const fills = [background, theme.row, ...(onButtons.includes(part) ? [theme.line] : [])];
      return Math.min(...fills.map((fill) => contrast(color, fill)));
    };
    // As far as the theme's own text allows: a color can't read better than the text itself.
    const reaches = (part: keyof Theme, ratio: number) =>
      expect(onFills(part)).toBeGreaterThanOrEqual(Math.min(ratio, onFills(part, theme.text)));
    for (const part of TEXT) reaches(part, 4.5);
    for (const part of MARKS) reaches(part, 3);
  });

  it("keeps Rex's own colors, whatever the terminal's, lightening any too dark to read", () => {
    const theme = themeFrom(DRACULA, "dark");
    expect(theme).toMatchObject({ orange: "#ff8a3d", pink: "#ff4fa3" });
    expect(contrast("#8f5cff", theme.row)).toBeLessThan(3);
    expect(theme.violet).not.toBe("#8f5cff");
  });

  it("makes a mark that's hard to read readable, keeping its hue", () => {
    const theme = themeFrom(XTERM, "dark");
    expect(contrast("#0000ee", "#000000")).toBeLessThan(3);
    expect(contrast(theme.accent, "#000000")).toBeGreaterThanOrEqual(3);
    const [r, g, b] = [1, 3, 5].map((at) => Number.parseInt(theme.accent.slice(at, at + 2), 16));
    expect(b).toBeGreaterThan(Math.max(r ?? 0, g ?? 0)); // still blue
  });

  it("fills with tints of the background, toward the text, on light themes as on dark", () => {
    for (const [colors, mode] of [
      [DRACULA, "dark"],
      [SOLARIZED_LIGHT, "light"],
    ] as const) {
      const theme = themeFrom(colors, mode);
      const fromBackground = (part: keyof Theme) =>
        contrast(theme[part], colors.defaultBackground ?? "");
      expect(fromBackground("row")).toBeGreaterThan(1);
      expect(fromBackground("field")).toBeGreaterThan(fromBackground("row"));
      expect(fromBackground("line")).toBeGreaterThan(fromBackground("field"));
      expect(fromBackground("border")).toBeGreaterThan(fromBackground("line"));
    }
  });

  it.each([
    ["dark", DRACULA],
    ["light", SOLARIZED_LIGHT],
    ["poor-contrast", XTERM],
    ["low-contrast", LOW_CONTRAST],
    ["silent", null],
  ] as const)("keeps a strong button's text readable on a %s theme", (_kind, colors) => {
    const theme = themeFrom(colors, null);
    const ownText = contrast(theme.text, colors?.defaultBackground ?? "#0d1117");
    for (const fill of [theme.strong, theme.strongHover])
      expect(contrast(theme.onStrong, fill)).toBeGreaterThanOrEqual(Math.min(4.5, ownText));
  });

  it("puts text on a strong button in whichever of the text and background reads better", () => {
    for (const colors of [DRACULA, SOLARIZED_LIGHT, XTERM]) {
      const theme = themeFrom(colors, null);
      const other =
        theme.onStrong === colors.defaultForeground
          ? colors.defaultBackground
          : colors.defaultForeground;
      expect(contrast(theme.onStrong, theme.strong)).toBeGreaterThanOrEqual(
        contrast(other ?? "", theme.strong),
      );
    }
  });
});

describe("a theme when the terminal doesn't say", () => {
  it("is the neutral dark one, or the light one on a light theme", () => {
    expect(themeFrom(null, null)).toEqual(themeFrom(null, "dark"));
    expect(themeFrom(null, "dark")).toMatchObject({ text: "#f0f6fc", accent: "#58a6ff" });
    expect(themeFrom(null, "light")).toMatchObject({ text: "#1f2328", accent: "#0969da" });
  });

  it("takes only the colors it's missing, or can't read, from the neutral ones", () => {
    const partial = terminal("#282a36", "rgb:f8/f8/f2", ["#21222c", "#ff5555"]);
    expect(themeFrom(partial, "dark")).toMatchObject({
      text: "#f0f6fc", // which it gave in a form that can't be read
      bad: "#ff5555",
      accent: "#58a6ff",
    });
  });
});
