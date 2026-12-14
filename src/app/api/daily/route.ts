import { json, fail, owner } from "@/lib/server/http";
import { gulfDate, dailyAttempt } from "@/lib/server/daily";

export async function GET() {
  try {
    const o = await owner();
    const day = gulfDate();
    const a = await dailyAttempt(day, o.playerId, o.deviceId);
    return json({ day, attempt: a });
  } catch (e) {
    return fail(e);
  }
}
