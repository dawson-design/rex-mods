// Checks the row icons' frames (shared/screen/signals/frames) against looks.json: each look has
// its frames in both themes, frames/index.ts imports each one, each PNG is the same size, and only
// a still look has one frame.

import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { NativeImage } from "@opentui/core";
import { FRAME_FILES } from "../shared/screen/signals/frames/index.ts";
import { FRAMES, frameFile, frameImage, type Look } from "../shared/screen/signals/SignalIcon.tsx";

const THEMES = ["dark", "light"] as const;
const looks = Object.keys(FRAMES) as Look[];
const files = (theme: string) =>
  readdirSync(
    fileURLToPath(new URL(`../shared/screen/signals/frames/${theme}/`, import.meta.url)),
  ).sort();

describe("the row icons' frames", () => {
  it.each(THEMES)("are, in %s, exactly each look's frames and no more", (theme) => {
    const expected = looks.flatMap((look) =>
      Array.from({ length: FRAMES[look].frames }, (_, i) => `${look}-${i}.png`),
    );
    expect(files(theme)).toEqual(expected.sort());
  });

  it("are each imported by frames/index.ts, so a compiled build embeds them", () => {
    const expected = THEMES.flatMap((theme) =>
      looks.flatMap((look) =>
        Array.from({ length: FRAMES[look].frames }, (_, i) => `${theme}/${look}-${i}`),
      ),
    );
    expect(Object.keys(FRAME_FILES).sort()).toEqual(expected.sort());
  });

  it("are all the same size", () => {
    const sizes = new Set(
      THEMES.flatMap((theme) =>
        looks.flatMap((look) =>
          Array.from({ length: FRAMES[look].frames }, (_, i) => {
            const image = NativeImage.decode(readFileSync(frameFile(theme, look, i)));
            const size = `${image.width}x${image.height}`;
            image.dispose();
            return size;
          }),
        ),
      ),
    );
    expect([...sizes]).toEqual(["224x224"]);
  });

  it("each show for some time", () => {
    for (const look of looks) expect(FRAMES[look].ms).toBeGreaterThan(0);
  });

  it("keep idle's clock and every PR look still, and move the bots' others", () => {
    const still: Look[] = [
      "idle",
      "failing",
      "review",
      "approved",
      "changes",
      "pending",
      "draft",
      "open",
    ];
    for (const look of looks) expect(FRAMES[look].frames > 1).toBe(!still.includes(look));
  });

  it("are see-through, unless laid over a row's color", () => {
    const alphas = (pixels: Uint8Array) => new Set(pixels.filter((_, at) => at % 4 === 3));
    const clear = frameImage("dark", "idle", 0, undefined).raw("rgba8").data;
    expect([...clear.slice(0, 4)]).toEqual([0, 0, 0, 0]); // the corner is outside the clock
    const laid = frameImage("dark", "idle", 0, "#123456").raw("rgba8").data;
    expect([...laid.slice(0, 4)]).toEqual([0x12, 0x34, 0x56, 255]);
    expect(alphas(laid)).toEqual(new Set([255]));
  });
});
