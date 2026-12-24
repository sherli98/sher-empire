import type { Candle } from "../src/lib/types";
export const clock: { now: () => number };
export function series(id: string, minutes: number, count: number, before?: number): Candle[];
export const handler: (req: { url: string }, res: { statusCode?: number; setHeader(k: string, v: string): void; end(b: string): void }) => void;
