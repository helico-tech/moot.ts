const WIDE = 400, HIGH = 320, LEAST = 80;

/** The room for a picture before it is there: its own shape, no larger than itself and the box, and not too small to press. */
export function room(width: number | null, height: number | null) {
  if (!width || !height) return { width: WIDE, height: HIGH };
  const scale = Math.min(1, WIDE / width, HIGH / height), fit = (n: number) => Math.max(LEAST, Math.round(n * scale));
  return { width: fit(width), height: fit(height) };
}
