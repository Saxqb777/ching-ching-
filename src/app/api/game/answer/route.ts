import { json, fail, body, owner } from "@/lib/server/http";
import { loadGame, answer, gameView } from "@/lib/server/game";
import { rememberGame } from "@/lib/server/memory";

export async function POST(req: Request) {
  try {
    const b = await body<{ gameId: string; choice: number; timeMs?: number; switches?: number; hovers?: Record<string, number>; timeout?: boolean }>(req);
    const o = await owner();
    const g = await loadGame(b.gameId, o);
    const r = await answer(g, Number(b.choice), { timeMs: Number(b.timeMs) || 0, switches: Number(b.switches) || 0, hovers: b.hovers, timeout: b.timeout === true });
    const ng = await loadGame(b.gameId, o);
    if (ng.status !== "active") await rememberGame(ng);
    return json({ result: r, game: await gameView(ng) });
  } catch (e) {
    return fail(e);
  }
}
