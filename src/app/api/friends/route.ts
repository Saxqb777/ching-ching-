import { json, fail, body, owner } from "@/lib/server/http";
import { q } from "@/lib/server/db";
import { GameError } from "@/lib/server/game";

export async function POST(req: Request) {
  try {
    const b = await body<{ code: string }>(req);
    const o = await owner();
    if (!o.playerId) throw new GameError("Create your vault first", 401);
    const code = String(b.code ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    const f = (await q<{ id: string; name: string }>`SELECT id, name FROM players WHERE code = ${code}`)[0];
    if (!f) throw new GameError("No vault with that code");
    if (f.id === o.playerId) throw new GameError("That's your own code");
    await q`INSERT INTO friendships (player_id, friend_id) VALUES (${o.playerId}, ${f.id}), (${f.id}, ${o.playerId}) ON CONFLICT DO NOTHING`;
    return json({ friend: { name: f.name } });
  } catch (e) {
    return fail(e);
  }
}
