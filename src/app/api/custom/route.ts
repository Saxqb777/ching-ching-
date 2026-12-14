import { fail, body, owner, aiGuard, json } from "@/lib/server/http";
import { buildCustomGame } from "@/lib/server/custom";
import { createGame, gameView, GameError } from "@/lib/server/game";
import { aiAvailable } from "@/lib/server/ai";

export const maxDuration = 180;

/** Streams NDJSON progress: {stage} lines, then {game} or {error}. */
export async function POST(req: Request) {
  try {
    const b = await body<{ topic: string }>(req);
    const topic = String(b.topic ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
    if (topic.length < 3) throw new GameError("Type a topic with at least 3 letters");
    const o = await owner();
    if (!(await aiAvailable())) throw new GameError("Custom vaults are resting for today. Try Classic or the Daily Vault.", 503);
    if (!(await aiGuard("custom", o.deviceId, 2, 4))) throw new GameError("You've minted enough custom vaults for today. Come back tomorrow.", 429);
    const enc = new TextEncoder();
    const stream = new ReadableStream({
      async start(ctl) {
        const send = (o2: unknown) => ctl.enqueue(enc.encode(JSON.stringify(o2) + "\n"));
        const ping = setInterval(() => send({ ping: Date.now() }), 5000);
        try {
          const r = await buildCustomGame(topic, o.playerId, (stage) => send({ stage }));
          if ("error" in r) send({ error: r.error });
          else {
            const g = await createGame({ mode: "custom", playerId: o.playerId, deviceId: o.deviceId, plan: r.plan, topic });
            send({ game: await gameView(g), kept: r.kept });
          }
        } catch (e) {
          console.error(e);
          send({ error: "The vault printer jammed. Try again in a moment." });
        } finally {
          clearInterval(ping);
          ctl.close();
        }
      },
    });
    return new Response(stream, { headers: { "content-type": "application/x-ndjson", "cache-control": "no-store", "x-accel-buffering": "no" } });
  } catch (e) {
    return fail(e);
  }
}

export async function GET() {
  return json({ available: await aiAvailable() });
}
