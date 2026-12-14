import "server-only";
import { q } from "./db";
import { fmtAED, LADDER } from "@/lib/ladder";
import type { GameRow } from "./game";

type Mem = {
  category_stats: Record<string, { shown: number; correct: number }>;
  lifeline_stats: Record<string, number>;
  avg_answer_ms: number | null;
  best_prize_aed: number;
  biggest_fails: { lost: number; level: number; category: string; question: string; at: string }[];
  funny_moments: { note: string; at: string }[];
  skill_rating: number;
  summary: string | null;
};

/** Update the player's long-term memory after a game ends. */
export async function rememberGame(g: GameRow) {
  if (!g.player_id) return;
  const answers = await q<{ level: number; correct: boolean | null; time_ms: number; lifelines_used: string[]; category: string; text: string; chosen_index: number | null }>`
    SELECT ga.level, ga.correct, ga.time_ms, ga.lifelines_used, ga.chosen_index, qu.category, qu.text
    FROM game_answers ga JOIN questions qu ON qu.id = ga.question_id WHERE ga.game_id = ${g.id} ORDER BY ga.id`;
  const cur = (await q<Mem>`SELECT * FROM player_memory WHERE player_id = ${g.player_id}`)[0];
  const m: Mem = cur ?? { category_stats: {}, lifeline_stats: {}, avg_answer_ms: null, best_prize_aed: 0, biggest_fails: [], funny_moments: [], skill_rating: 8, summary: null };
  const cats = { ...m.category_stats };
  const lls = { ...m.lifeline_stats };
  let msSum = 0, msN = 0;
  const funny = [...m.funny_moments];
  const now = new Date().toISOString().slice(0, 10);
  for (const a of answers) {
    if (a.correct !== null) {
      const c = (cats[a.category] ??= { shown: 0, correct: 0 });
      c.shown++;
      if (a.correct) c.correct++;
      msSum += a.time_ms;
      msN++;
    }
    for (const l of a.lifelines_used ?? []) {
      lls[l] = (lls[l] ?? 0) + 1;
      if (a.level <= 2) funny.push({ note: `burned a lifeline (${l}) on question ${a.level}`, at: now });
    }
    if (a.correct === false && a.time_ms < 2500 && a.level >= 5) funny.push({ note: `answered question ${a.level} in under 3 seconds and got it wrong`, at: now });
  }
  lls._games = (lls._games ?? 0) + 1;
  const last = answers[answers.length - 1];
  const fails = [...m.biggest_fails];
  if (g.status === "lost" || g.status === "timeout") {
    const lostAmount = LADDER[g.level - 2] ? LADDER[g.level - 2] - g.prize_aed : 0;
    if (last && lostAmount > 0) fails.push({ lost: lostAmount, level: g.level, category: last.category, question: last.text.slice(0, 120), at: now });
    fails.sort((a, b) => b.lost - a.lost);
    if (g.status === "timeout") funny.push({ note: `ran out of time on question ${g.level}`, at: now });
  }
  if (g.status === "walked" && g.level <= 3) funny.push({ note: `walked away on question ${g.level} with ${fmtAED(g.prize_aed)}`, at: now });
  const avg = msN ? Math.round(((m.avg_answer_ms ?? msSum / msN) * 3 + msSum / msN) / 4) : m.avg_answer_ms;
  const best = Math.max(m.best_prize_aed, g.prize_aed);
  const summary = buildSummary({ ...m, category_stats: cats, lifeline_stats: lls, avg_answer_ms: avg, best_prize_aed: best, biggest_fails: fails.slice(0, 5), funny_moments: funny.slice(-6) }, g);
  await q`INSERT INTO player_memory (player_id, category_stats, lifeline_stats, avg_answer_ms, best_prize_aed, biggest_fails, funny_moments, summary)
          VALUES (${g.player_id}, ${JSON.stringify(cats)}::jsonb, ${JSON.stringify(lls)}::jsonb, ${avg}, ${best}, ${JSON.stringify(fails.slice(0, 5))}::jsonb, ${JSON.stringify(funny.slice(-6))}::jsonb, ${summary})
          ON CONFLICT (player_id) DO UPDATE SET category_stats = EXCLUDED.category_stats, lifeline_stats = EXCLUDED.lifeline_stats, avg_answer_ms = EXCLUDED.avg_answer_ms,
            best_prize_aed = EXCLUDED.best_prize_aed, biggest_fails = EXCLUDED.biggest_fails, funny_moments = EXCLUDED.funny_moments, summary = EXCLUDED.summary, updated_at = now()`;
}

function buildSummary(m: Mem, last: GameRow): string {
  const parts: string[] = [];
  const games = m.lifeline_stats._games ?? 1;
  parts.push(`Games played: ${games}. Best ever: ${fmtAED(m.best_prize_aed)}.`);
  const ranked = Object.entries(m.category_stats).filter(([, s]) => s.shown >= 2).map(([c, s]) => ({ c, r: s.correct / s.shown, s }));
  ranked.sort((a, b) => b.r - a.r);
  if (ranked.length) {
    const strong = ranked.slice(0, 2).filter((x) => x.r >= 0.6).map((x) => `${x.c} (${x.s.correct}/${x.s.shown})`);
    const weak = ranked.slice(-2).filter((x) => x.r < 0.6).map((x) => `${x.c} (${x.s.correct}/${x.s.shown})`);
    if (strong.length) parts.push(`Strong in ${strong.join(", ")}.`);
    if (weak.length) parts.push(`Weak in ${weak.join(", ")}.`);
  }
  const ll = Object.entries(m.lifeline_stats).filter(([k]) => k !== "_games").sort((a, b) => b[1] - a[1]);
  if (ll.length) parts.push(`Favourite lifeline: ${ll[0][0]} (used ${ll[0][1]} times).`);
  if (m.avg_answer_ms) parts.push(`Typical answer time: ${(m.avg_answer_ms / 1000).toFixed(1)}s (${m.avg_answer_ms < 7000 ? "fast, impulsive" : m.avg_answer_ms > 16000 ? "slow, agonises" : "steady"}).`);
  const f = m.biggest_fails[0];
  if (f) parts.push(`Biggest fail: lost ${fmtAED(f.lost)} on a ${f.category} question at step ${f.level} ("${f.question}").`);
  const lastLine = last.status === "won" ? "Last game: WON the million." : last.status === "walked" ? `Last game: walked away with ${fmtAED(last.prize_aed)} at step ${last.level}.` : `Last game: went out at step ${last.level} with ${fmtAED(last.prize_aed)}.`;
  parts.push(lastLine);
  if (m.funny_moments.length) parts.push(`Funny: ${m.funny_moments.slice(-2).map((x) => x.note).join("; ")}.`);
  return parts.join(" ");
}

export async function memorySummary(playerId: string | null): Promise<string | null> {
  if (!playerId) return null;
  const r = await q<{ summary: string | null }>`SELECT summary FROM player_memory WHERE player_id = ${playerId}`;
  return r[0]?.summary ?? null;
}

/** Friends' best scores, for rivalry trash talk. */
export async function rivals(playerId: string | null): Promise<{ name: string; best: number }[]> {
  if (!playerId) return [];
  return q<{ name: string; best: number }>`
    SELECT p.name, COALESCE(pm.best_prize_aed, 0) AS best FROM friendships f
    JOIN players p ON p.id = f.friend_id LEFT JOIN player_memory pm ON pm.player_id = p.id
    WHERE f.player_id = ${playerId} ORDER BY best DESC LIMIT 5`;
}

/** Level the player went out at last time (the "ghost bar"). */
export async function lastFallLevel(playerId: string | null, deviceId: string): Promise<number | null> {
  const r = playerId
    ? await q<{ level: number }>`SELECT level FROM games WHERE player_id = ${playerId} AND status IN ('lost','timeout') ORDER BY started_at DESC LIMIT 1`
    : await q<{ level: number }>`SELECT level FROM games WHERE device_id = ${deviceId} AND status IN ('lost','timeout') ORDER BY started_at DESC LIMIT 1`;
  return r[0]?.level ?? null;
}
