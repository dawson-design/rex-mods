// Lays an icon frame's pixels over a solid color, for the highlighted row. Terminals draw a picture
// over its cells' own color, but OpenTUI resets the cells under a picture to the terminal's
// background, so a see-through frame shows a square of that background on a row with its own color.
// A frame already laid over the row's color hides those cells. SignalIcon.tsx uses it.

/**
 * The pixels of a picture laid over a solid color, all of them opaque.
 * @param pixels the picture as rows of RGBA bytes, alpha not premultiplied, 4 bytes a pixel.
 * @param color the color under it, as #rrggbb.
 * @returns new RGBA bytes, the same size, with every alpha 255.
 */
export function overColor(pixels: Uint8Array, color: string): Uint8Array {
  const under = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
  const out = new Uint8Array(pixels.length);
  for (let at = 0; at < pixels.length; at += 4) {
    const alpha = (pixels[at + 3] ?? 0) / 255;
    for (let channel = 0; channel < 3; channel++) {
      const over = pixels[at + channel] ?? 0;
      out[at + channel] = Math.round(over * alpha + (under[channel] ?? 0) * (1 - alpha));
    }
    out[at + 3] = 255;
  }
  return out;
}
