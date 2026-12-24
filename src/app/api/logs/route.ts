import { guard, json } from "@/lib/security/guard";
import { logs } from "@/lib/state";
export const GET = guard({ name: "logs" }, async (_req, { db }) => json(await logs(db)));
