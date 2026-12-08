// Tests overColor, which lays an icon frame over the highlighted row's color.

import { describe, expect, it } from "bun:test";
import { overColor } from "../shared/screen/signals/blend.ts";

describe("overColor", () => {
  it("shows the color where the picture is clear", () => {
    expect([...overColor(Uint8Array.of(9, 9, 9, 0), "#204060")]).toEqual([0x20, 0x40, 0x60, 255]);
  });

  it("keeps an opaque pixel as it is", () => {
    expect([...overColor(Uint8Array.of(200, 100, 50, 255), "#204060")]).toEqual([
      200, 100, 50, 255,
    ]);
  });

  it("mixes a half-clear pixel with the color", () => {
    expect([...overColor(Uint8Array.of(255, 255, 255, 128), "#000000")]).toEqual([
      128, 128, 128, 255,
    ]);
  });

  it("does each pixel on its own and leaves the picture as it was", () => {
    const pixels = Uint8Array.of(255, 0, 0, 255, 0, 0, 0, 0);
    expect([...overColor(pixels, "#00ff00")]).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
    expect([...pixels]).toEqual([255, 0, 0, 255, 0, 0, 0, 0]);
  });
});
