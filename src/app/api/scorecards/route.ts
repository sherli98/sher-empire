import { guard, json } from "@/lib/security/guard";
import { scorecards } from "@/lib/state";
export const GET = guard({ name: "scorecards" }, async (_req, { db }) => json(await scorecards(db)));
