import "server-only";
import { q, qRaw } from "./db";

/** Today's date in the UAE (UTC+4). */
export function gulfDate(d = new Date()): string {
  return new Date(d.getTime() + 4 * 3600_000).toISOString().slice(0, 10);
}

/** Same 15 questions for everyone today: one per level, ascending difficulty, rotating categories. */
export async function dailyPlan(day = gulfDate()): Promise<number[]> {
  const ex = await q<{ question_ids: number[] }>`SELECT question_ids FROM daily_challenges WHERE day = ${day}`;
  if (ex[0]) return ex[0].question_ids;
  const ids: number[] = [];
  const usedCats: string[] = [];
  for (let level = 1; level <= 15; level++) {
    const r = await qRaw<{ id: number; category: string }>(
      `SELECT id, category FROM questions
       WHERE status = 'verified' AND source = 'bank' AND difficulty = $1
         AND NOT (id = ANY($2::int[])) AND NOT (category = ANY($3::text[]))
         AND id NOT IN (SELECT unnest(question_ids) FROM daily_challenges WHERE day > ($4::date - 120))
       ORDER BY md5(id::text || $4) LIMIT 1`,
      [level, ids, usedCats.slice(-6), day],
    );
    const row = r[0] ?? (await qRaw<{ id: number; category: string }>(`SELECT id, category FROM questions WHERE status='verified' AND source='bank' AND difficulty=$1 AND NOT (id = ANY($2::int[])) ORDER BY md5(id::text || $3) LIMIT 1`, [level, ids, day]))[0];
    ids.push(row.id);
    usedCats.push(row.category);
  }
  await q`INSERT INTO daily_challenges (day, question_ids) VALUES (${day}, ${ids}) ON CONFLICT (day) DO NOTHING`;
  const fin = await q<{ question_ids: number[] }>`SELECT question_ids FROM daily_challenges WHERE day = ${day}`;
  return fin[0].question_ids;
}

export async function dailyAttempt(day: string, playerId: string | null, deviceId: string) {
  const r = playerId
    ? await q<{ id: string; status: string; prize_aed: number }>`SELECT id, status, prize_aed FROM games WHERE mode = 'daily' AND daily_date = ${day} AND (player_id = ${playerId} OR device_id = ${deviceId}) ORDER BY started_at LIMIT 1`
    : await q<{ id: string; status: string; prize_aed: number }>`SELECT id, status, prize_aed FROM games WHERE mode = 'daily' AND daily_date = ${day} AND device_id = ${deviceId} ORDER BY started_at LIMIT 1`;
  return r[0] ?? null;
}
