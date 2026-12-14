import { json, fail, body, owner } from "@/lib/server/http";
import { createGame, gameView, GameError } from "@/lib/server/game";
import { randomUUID } from "node:crypto";

export async function POST(req: Request) {
  try {
    const b = await body<{ names: string[] }>(req);
    const names = (b.names ?? []).map((n) => String(n).replace(/\s+/g, " ").trim().slice(0, 18)).filter((n) => n.length > 0);
    if (names.length < 2 || names.length > 8) throw new GameError("Party mode needs 2 to 8 players");
    const o = await owner();
    const partyId = randomUUID();
    const games = [];
    for (const n of names) {
      const g = await createGame({ mode: "party", playerId: null, deviceId: o.deviceId, partyId, partyName: n });
      games.push(await gameView(g));
    }
    return json({ partyId, games });
  } catch (e) {
    return fail(e);
  }
}
