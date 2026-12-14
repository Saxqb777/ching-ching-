import { json, fail, owner } from "@/lib/server/http";
import { loadGame, gameView } from "@/lib/server/game";

export async function GET(req: Request) {
  try {
    const id = new URL(req.url).searchParams.get("id") ?? "";
    const o = await owner();
    return json({ game: await gameView(await loadGame(id, o)) });
  } catch (e) {
    return fail(e);
  }
}
