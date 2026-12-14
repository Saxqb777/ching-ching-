import { json, fail, body, owner } from "@/lib/server/http";
import { loadGame, walkAway, gameView } from "@/lib/server/game";
import { rememberGame } from "@/lib/server/memory";

export async function POST(req: Request) {
  try {
    const b = await body<{ gameId: string }>(req);
    const o = await owner();
    const g = await loadGame(b.gameId, o);
    const r = await walkAway(g);
    const ng = await loadGame(b.gameId, o);
    await rememberGame(ng);
    return json({ result: r, game: await gameView(ng) });
  } catch (e) {
    return fail(e);
  }
}
