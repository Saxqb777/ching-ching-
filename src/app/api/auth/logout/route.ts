import { json } from "@/lib/server/http";
import { clearPlayerCookie } from "@/lib/server/session";
export async function POST() {
  await clearPlayerCookie();
  return json({ ok: true });
}
