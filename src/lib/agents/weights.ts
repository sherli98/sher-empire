import { clamp } from "../indicators";

export const MIN_SCORED = 20;

/** 1.0x until 20 scored calls, then 0.5x to 1.5x from hit rate minus a penalty for bad calibration. */
export function dynamicWeight(scored: number, accuracy: number, calibrationError: number) {
  if (scored < MIN_SCORED) return 1;
  return Math.round(clamp(1 + (accuracy - 0.5) * 2.5 - Math.max(0, calibrationError - 0.1), 0.5, 1.5) * 100) / 100;
}
