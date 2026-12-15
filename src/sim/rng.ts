/**
 * rng.ts — a tiny random number generator whose state is saved in the station.
 *
 * Why not Math.random()? Because both phones must get the SAME "random"
 * results (which room a meteorite hits, who arrives in an escape pod).
 * Storing the generator's state (`state.seed`) in the save makes that happen.
 *
 * Always roll dice through these helpers, never with Math.random(), inside sim/.
 */
import type { StationState } from './types';

/** Returns a number from 0 (inclusive) to 1 (exclusive) and advances state.seed. (mulberry32) */
export function rand(s: StationState): number {
  s.seed = (s.seed + 0x6d2b79f5) | 0;
  let t = s.seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Whole number from min to max, both included. */
export function randInt(s: StationState, min: number, max: number): number {
  return min + Math.floor(rand(s) * (max - min + 1));
}

/** Pick one item from a list. */
export function pick<T>(s: StationState, list: readonly T[]): T {
  return list[Math.floor(rand(s) * list.length)];
}

/** True with the given chance (0..1). */
export function chance(s: StationState, p: number): boolean {
  return rand(s) < p;
}
