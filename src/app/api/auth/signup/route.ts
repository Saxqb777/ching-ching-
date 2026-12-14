import { json, fail, body, owner } from "@/lib/server/http";
import { hashPin, newVaultCode, setPlayerCookie, clientIp } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/spend";
import { q } from "@/lib/server/db";
import { randomUUID } from "node:crypto";
import { GameError } from "@/lib/server/game";
import { parseContact } from "@/lib/server/contact";

export async function POST(req: Request) {
  try {
    const b = await body<{ name: string; contact: string; pin: string; invite?: string }>(req);
    const ip = await clientIp();
    if (!(await rateLimit(`signup:${ip}`, 8, 3600))) throw new GameError("Too many sign-ups from this network. Try later.", 429);
    const name = String(b.name ?? "").replace(/\s+/g, " ").trim().slice(0, 24);
    if (name.length < 2) throw new GameError("Name needs at least 2 letters");
    if (!/^\d{4}$/.test(String(b.pin ?? ""))) throw new GameError("PIN must be 4 digits");
    const c = parseContact(b.contact);
    const exists = await q`SELECT 1 FROM players WHERE email = ${c.email} OR phone = ${c.phone}`;
    if (exists.length) throw new GameError("That email or phone already has a vault. Log in instead.", 409);
    const o = await owner();
    const id = randomUUID();
    let code = newVaultCode();
    for (let i = 0; i < 5; i++) {
      const clash = await q`SELECT 1 FROM players WHERE code = ${code}`;
      if (!clash.length) break;
      code = newVaultCode();
    }
    await q`INSERT INTO players (id, name, email, phone, pin_hash, code, last_seen_at) VALUES (${id}, ${name}, ${c.email}, ${c.phone}, ${hashPin(b.pin)}, ${code}, now())`;
    // claim this device's anonymous games
    await q`UPDATE games SET player_id = ${id} WHERE device_id = ${o.deviceId} AND player_id IS NULL`;
    if (b.invite) {
      const inv = (await q<{ id: string }>`SELECT id FROM players WHERE code = ${String(b.invite).toUpperCase()}`)[0];
      if (inv) await q`INSERT INTO friendships (player_id, friend_id) VALUES (${id}, ${inv.id}), (${inv.id}, ${id}) ON CONFLICT DO NOTHING`;
    }
    await setPlayerCookie(id);
    return json({ player: { id, name, code } });
  } catch (e) {
    return fail(e);
  }
}
