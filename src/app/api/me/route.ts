import { json, fail, owner } from "@/lib/server/http";
import { q } from "@/lib/server/db";

export async function GET() {
  try {
    const o = await owner();
    if (!o.player) return json({ player: null });
    const mem = (await q`SELECT best_prize_aed, summary, category_stats, skill_rating FROM player_memory WHERE player_id = ${o.player.id}`)[0] ?? null;
    const friends = await q`SELECT p.name, p.code, COALESCE(pm.best_prize_aed,0) AS best FROM friendships f JOIN players p ON p.id = f.friend_id LEFT JOIN player_memory pm ON pm.player_id = p.id WHERE f.player_id = ${o.player.id} ORDER BY best DESC`;
    const games = (await q`SELECT count(*)::int AS n FROM games WHERE player_id = ${o.player.id} AND status <> 'active'`)[0];
    return json({ player: { name: o.player.name, code: o.player.code }, memory: mem, friends, games: games.n });
  } catch (e) {
    return fail(e);
  }
}
