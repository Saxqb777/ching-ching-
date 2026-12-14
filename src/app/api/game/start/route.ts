import { json, fail, body, owner } from "@/lib/server/http";
import { createGame, gameView, GameError } from "@/lib/server/game";
import { dailyPlan, dailyAttempt, gulfDate } from "@/lib/server/daily";
import { lastFallLevel } from "@/lib/server/memory";
import { markOutcome } from "@/lib/server/host";
import { q } from "@/lib/server/db";

export async function POST(req: Request) {
  try {
    const b = await body<{ mode?: string; previousGameId?: string }>(req);
    const o = await owner();
    const mode = b.mode === "daily" ? "daily" : "classic";
    let plan: number[] | null = null;
    let day: string | null = null;
    if (mode === "daily") {
      day = gulfDate();
      const prior = await dailyAttempt(day, o.playerId, o.deviceId);
      if (prior && prior.status !== "active") throw new GameError("You've already played today's Daily Vault. New vault at midnight UAE time.", 409);
      if (prior) {
        const g = (await q`SELECT * FROM games WHERE id = ${prior.id}`)[0] as any;
        return json({ game: await gameView(g), resumed: true });
      }
      plan = await dailyPlan(day);
    }
    if (b.previousGameId && /^[0-9a-f-]{36}$/.test(b.previousGameId)) markOutcome(b.previousGameId, "replayed").catch(() => {});
    const g = await createGame({ mode, playerId: o.playerId, deviceId: o.deviceId, plan, dailyDate: day });
    const lastFall = await lastFallLevel(o.playerId, o.deviceId);
    return json({ game: await gameView(g), lastFall, playerName: o.player?.name ?? null });
  } catch (e) {
    return fail(e);
  }
}
