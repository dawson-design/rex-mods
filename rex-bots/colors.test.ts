// Checks how a bot's color is picked (screen/colors.ts): the file's choice, else one from its name.

import { describe, expect, it } from "bun:test";
import { BOT_COLORS } from "./bot.ts";
import { colorFor } from "./screen/colors.ts";

describe("a bot's color", () => {
  it("is the one its file chooses", () => {
    for (const color of BOT_COLORS) expect(colorFor("github.md", color)).toBe(color);
  });

  it("is picked from the file's name when auto, the same each time", () => {
    expect(colorFor("github.md", "auto")).toBe(colorFor("github.md", "auto"));
  });

  it("comes in every color across bots' names", () => {
    const names = Array.from({ length: 60 }, (_, i) => `bot-${i}.md`);
    expect(new Set(names.map((name) => colorFor(name, "auto")))).toEqual(new Set(BOT_COLORS));
  });
});
