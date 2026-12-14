import { json, fail, owner } from "@/lib/server/http";
import { q } from "@/lib/server/db";
import { gulfDate } from "@/lib/server/daily";

export async function GET(req: Request) {
  try {
    const scope = new URL(req.url).searchParams.get("scope") ?? "global";
    const o = await owner();
    let rows: any[] = [];
    if (scope === "daily") {
      rows = await q`SELECT COALESCE(p.name, 'Guest') AS name, g.prize_aed AS prize, g.level, g.total_ms AS ms, g.status
                     FROM games g LEFT JOIN players p ON p.id = g.player_id
                     WHERE g.mode = 'daily' AND g.daily_date = ${gulfDate()} AND g.status <> 'active'
                     ORDER BY g.prize_aed DESC, g.total_ms ASC LIMIT 50`;
    } else if (scope === "friends") {
      if (!o.playerId) return json({ rows: [], needsAccount: true });
      rows = await q`SELECT p.name, COALESCE(pm.best_prize_aed,0) AS prize, (p.id = ${o.playerId}) AS me
                     FROM players p LEFT JOIN player_memory pm ON pm.player_id = p.id
                     WHERE p.id = ${o.playerId} OR p.id IN (SELECT friend_id FROM friendships WHERE player_id = ${o.playerId})
                     ORDER BY prize DESC LIMIT 50`;
    } else {
      rows = await q`SELECT p.name, pm.best_prize_aed AS prize, (p.id = ${o.playerId}) AS me
                     FROM player_memory pm JOIN players p ON p.id = pm.player_id
                     WHERE pm.best_prize_aed > 0 ORDER BY pm.best_prize_aed DESC, pm.updated_at ASC LIMIT 50`;
    }
    return json({ rows });
  } catch (e) {
    return fail(e);
  }
}
