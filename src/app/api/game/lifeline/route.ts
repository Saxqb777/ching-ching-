import { json, fail, body, owner } from "@/lib/server/http";
import { loadGame, useLifeline, gameView } from "@/lib/server/game";
import type { Lifeline } from "@/lib/ladder";

export async function POST(req: Request) {
  try {
    const b = await body<{ gameId: string; type: Lifeline; friendId?: string }>(req);
    const o = await owner();
    const g = await loadGame(b.gameId, o);
    const r = await useLifeline(g, b.type, { friendId: b.friendId });
    return json({ payload: r.payload, game: await gameView(r.game) });
  } catch (e) {
    return fail(e);
  }
}
