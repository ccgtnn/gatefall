/** Project seeded RNG (the same LCG used by bot rollouts and the arena). */
export function seeded(seed) {
  return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}
