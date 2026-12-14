import { json, fail, body } from "@/lib/server/http";
import { checkPin, setPlayerCookie, clientIp } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/spend";
import { q } from "@/lib/server/db";
import { GameError } from "@/lib/server/game";
import { parseContact } from "@/lib/server/contact";

export async function POST(req: Request) {
  try {
    const b = await body<{ contact: string; pin: string }>(req);
    const ip = await clientIp();
    const c = parseContact(b.contact);
    if (!(await rateLimit(`login:${ip}`, 20, 3600)) || !(await rateLimit(`login:${c.email ?? c.phone}`, 8, 3600))) throw new GameError("Too many attempts. Wait a bit.", 429);
    const p = (await q<{ id: string; name: string; code: string; pin_hash: string }>`SELECT id, name, code, pin_hash FROM players WHERE email = ${c.email} OR phone = ${c.phone}`)[0];
    if (!p || !checkPin(String(b.pin ?? ""), p.pin_hash)) throw new GameError("That contact and PIN don't match", 401);
    await q`UPDATE players SET last_seen_at = now() WHERE id = ${p.id}`;
    await setPlayerCookie(p.id);
    return json({ player: { id: p.id, name: p.name, code: p.code } });
  } catch (e) {
    return fail(e);
  }
}
