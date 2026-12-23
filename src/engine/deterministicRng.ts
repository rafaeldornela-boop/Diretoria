/**
 * Pure deterministic math, hashing, and PRNG primitives shared across engines.
 * Zero engine dependencies to prevent circular imports.
 */
export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

/**
 * Deterministic hash in [0, 1) for stable migration & reproducible defaults.
 */
export function hashString01(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

export function createSeededRng(seed: string | number): () => number {
  let s =
    typeof seed === 'number'
      ? (seed >>> 0) || 1
      : Math.floor(hashString01(seed) * 2147483647) || 1;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
