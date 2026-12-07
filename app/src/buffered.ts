/**
 * How much of a video's stretch from `from` to `to` seconds has come (the buffered ranges inside it,
 * of its length), 0 to 1, in hundredths, rounded down: what the picture's loader shows of a video
 * loading (the engine's sources, the reel's view, the plain footage). None while the browser cannot
 * tell (its length not known yet, or no ranges to read). A module of its own, importing nothing, so
 * that the reel side takes nothing of the engine's or the shell's with it.
 */
export const bufferedShare = (v: HTMLMediaElement, from = 0, to = Infinity): number | undefined => {
  const d = v.duration;
  const b = v.buffered as TimeRanges | undefined;
  if (!b || typeof b.length !== "number" || !(d > 0) || !Number.isFinite(d)) return undefined;
  const a = Math.max(0, Math.min(from, d)),
    z = Math.min(to, d);
  if (!(z > a)) return undefined;
  let got = 0;
  for (let i = 0; i < b.length; i++) got += Math.max(0, Math.min(b.end(i), z) - Math.max(b.start(i), a));
  return Math.floor(Math.max(0, Math.min(1, got / (z - a))) * 100) / 100;
};
