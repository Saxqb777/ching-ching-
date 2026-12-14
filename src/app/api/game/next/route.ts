import { json, fail, body, owner } from "@/lib/server/http";
import { loadGame, serveQuestion, gameView } from "@/lib/server/game";

export async function POST(req: Request) {
  try {
    const b = await body<{ gameId: string }>(req);
    const o = await owner();
    let g = await loadGame(b.gameId, o);
    g = await serveQuestion(g);
    return json({ game: await gameView(g) });
  } catch (e) {
    return fail(e);
  }
}
