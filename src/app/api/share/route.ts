import { json, body } from "@/lib/server/http";
import { markOutcome } from "@/lib/server/host";
export async function POST(req: Request) {
  const b = await body<{ gameId: string }>(req);
  if (/^[0-9a-f-]{36}$/.test(b.gameId ?? "")) await markOutcome(b.gameId, "shared").catch(() => {});
  return json({ ok: true });
}
