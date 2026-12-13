import gifenc from 'gifenc';

export interface GifFrame {
  rgba: Uint8Array | Uint8ClampedArray;
  delayMs: number;
}

/** Encodes RGBA frames (all `width` x `height`) into an endlessly looping GIF. */
export function encodeGif(frames: GifFrame[], width: number, height: number): Uint8Array {
  const { GIFEncoder, quantize, applyPalette } = gifenc;
  const gif = GIFEncoder();
  for (const frame of frames) {
    if (frame.rgba.length !== width * height * 4) throw new Error(`GIF frame is ${frame.rgba.length} bytes, expected ${width * height * 4}`);
    const palette = quantize(frame.rgba, 256);
    const index = applyPalette(frame.rgba, palette);
    gif.writeFrame(index, width, height, { palette, delay: Math.max(20, Math.round(frame.delayMs)) });
  }
  gif.finish();
  return gif.bytes();
}

/** Frame delays from capture times: each frame lasts until the next one; the last frame holds for `holdMs`. */
export function frameDelays(capturedAtMs: number[], holdMs = 1000): number[] {
  return capturedAtMs.map((at, i) => {
    const next = capturedAtMs[i + 1];
    return next === undefined ? holdMs : Math.max(20, next - at);
  });
}
