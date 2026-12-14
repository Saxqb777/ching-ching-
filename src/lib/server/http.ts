import "server-only";
import { unstable_rethrow } from "next/navigation";
import { GameError } from "./game";
import { currentPlayer, deviceId, clientIp } from "./session";
import { rateLimit } from "./spend";

export function json(data: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
}

export function fail(e: unknown) {
  unstable_rethrow(e);
  if (e instanceof GameError) return json({ error: e.message }, e.status);
  console.error(e);
  return json({ error: "Something went wrong in the vault. Try again." }, 500);
}

export async function body<T = any>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    return {} as T;
  }
}

export async function owner() {
  const [player, dev] = await Promise.all([currentPlayer(), deviceId()]);
  return { player, playerId: player?.id ?? null, deviceId: dev };
}

/** Per-IP + per-device limits for routes that call the AI. */
export async function aiGuard(kind: string, dev: string, perMin: number, perDay: number) {
  const ip = await clientIp();
  const ok =
    (await rateLimit(`ip:${ip}:${kind}:m`, perMin * 2, 60)) &&
    (await rateLimit(`dev:${dev}:${kind}:m`, perMin, 60)) &&
    (await rateLimit(`dev:${dev}:${kind}:d`, perDay, 86400)) &&
    (await rateLimit(`ip:${ip}:${kind}:d`, perDay * 3, 86400));
  return ok;
}

export function textStream(stream: ReadableStream<Uint8Array>, headers: Record<string, string> = {}) {
  return new Response(stream, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no", ...headers } });
}
