import "server-only";
import { randomUUID } from "node:crypto";
import { q, qRaw } from "./db";
import { LADDER, LIFELINES, type Lifeline, type GameView, type PublicQuestion, prizeFor, safetyNet, timeLimit, TIME_GRACE_MS, LIFELINE_BONUS_S } from "@/lib/ladder";
import { FRIENDS, friendKnows, expertKnows, statedConfidence } from "./personas";

export type GameRow = {
  id: string;
  player_id: string | null;
  device_id: string | null;
  mode: string;
  status: GameView["status"];
  level: number;
  question_id: number | null;
  asked_at: string | null;
  used_ids: number[];
  lifelines: Record<string, boolean>;
  q_state: QState;
  prize_aed: number;
  daily_date: string | null;
  party_id: string | null;
  party_name: string | null;
  q_plan: number[] | null;
  topic: string | null;
  total_ms: number;
  started_at: string;
};

export type QState = {
  removed?: number[];
  frozen?: boolean;
  doubleDip?: "off" | "armed" | "used";
  wrongGuess?: number | null;
  audience?: number[];
  phone?: { friendId: string; answer: number; confidence: number; until: number; turns: number } | null;
  expert?: { answer: number; confidence: number } | null;
  lifelinesUsed?: string[];
  swaps?: number;
};

export type QuestionRow = {
  id: number;
  text: string;
  options: string[];
  correct_index: number;
  difficulty: number;
  calibrated_difficulty: number | null;
  category: string;
  subtopic: string | null;
  explanation: string;
};

export class GameError extends Error {
  constructor(msg: string, public status = 400) {
    super(msg);
  }
}

// ---------- loading ----------

export async function loadGame(id: string, owner: { playerId: string | null; deviceId: string }): Promise<GameRow> {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new GameError("Unknown game", 404);
  const rows = await q<GameRow>`SELECT * FROM games WHERE id = ${id}`;
  const g = rows[0];
  if (!g) throw new GameError("Unknown game", 404);
  const mine = g.device_id === owner.deviceId || (!!owner.playerId && g.player_id === owner.playerId);
  if (!mine) throw new GameError("This game belongs to another device", 403);
  return g;
}

export async function loadQuestion(id: number): Promise<QuestionRow> {
  const r = await q<QuestionRow>`SELECT id, text, options, correct_index, difficulty, calibrated_difficulty, category, subtopic, explanation FROM questions WHERE id = ${id}`;
  if (!r[0]) throw new GameError("Question missing", 500);
  return r[0];
}

export function effDifficulty(qr: Pick<QuestionRow, "difficulty" | "calibrated_difficulty">) {
  return qr.calibrated_difficulty ?? qr.difficulty;
}

// ---------- skill / adaptive difficulty ----------

export async function playerSkill(playerId: string | null): Promise<number> {
  if (!playerId) return 8;
  const r = await q<{ skill_rating: number }>`SELECT skill_rating FROM player_memory WHERE player_id = ${playerId}`;
  const s = r[0]?.skill_rating;
  return s == null || s > 20 ? 8 : s;
}

/** Target difficulty for a ladder level, nudged by player skill so they stay on the edge. */
export function targetDifficulty(level: number, skill: number) {
  const offset = Math.max(-1.5, Math.min(2.5, (skill - 8) * 0.5));
  return Math.max(1, Math.min(15, level + offset));
}

export function pCorrect(skill: number, d: number) {
  return 1 / (1 + Math.exp((d - skill) * 0.6));
}

// ---------- picking questions ----------

async function pickFromBank(level: number, opts: { exclude: number[]; playerId: string | null; skill: number; avoidCategories: string[] }): Promise<number> {
  const target = targetDifficulty(level, opts.skill);
  const seen = opts.playerId
    ? (await q<{ question_id: number }>`SELECT ga.question_id FROM game_answers ga JOIN games g ON g.id = ga.game_id WHERE g.player_id = ${opts.playerId} ORDER BY ga.id DESC LIMIT 1500`).map((r) => r.question_id)
    : [];
  const exclude = [...new Set([...opts.exclude, ...seen])];
  for (const width of [0.55, 1.1, 2.1, 15]) {
    const rows = await qRaw<{ id: number }>(
      `SELECT id FROM questions
       WHERE status = 'verified' AND source = 'bank'
         AND COALESCE(calibrated_difficulty, difficulty) BETWEEN $1 AND $2
         AND NOT (id = ANY($3::int[]))
         AND NOT (category = ANY($4::text[]))
       ORDER BY random() LIMIT 1`,
      [target - width, target + width, exclude, width > 2 ? [] : opts.avoidCategories],
    );
    if (rows[0]) return rows[0].id;
  }
  // bank exhausted for this player: allow repeats
  const any = await qRaw<{ id: number }>(
    `SELECT id FROM questions WHERE status='verified' AND source='bank' AND NOT (id = ANY($1::int[])) ORDER BY abs(COALESCE(calibrated_difficulty, difficulty) - $2), random() LIMIT 1`,
    [opts.exclude, target],
  );
  if (!any[0]) throw new GameError("The question vault is empty right now", 503);
  return any[0].id;
}

async function recentCategories(ids: number[]): Promise<string[]> {
  if (!ids.length) return [];
  const last = ids.slice(-3);
  const r = await qRaw<{ category: string }>(`SELECT category FROM questions WHERE id = ANY($1::int[])`, [last]);
  return r.map((x) => x.category);
}

/** Choose the question for the game's current level (respecting plans for daily/custom). */
async function chooseQuestion(g: GameRow, opts: { swap?: boolean } = {}): Promise<number> {
  if (g.q_plan && g.q_plan.length >= 15) {
    if (!opts.swap) return g.q_plan[g.level - 1];
    // swaps: custom games keep spares after index 15
    const spare = g.q_plan.slice(15).find((id) => !g.used_ids.includes(id));
    if (spare) return spare;
  }
  const skill = g.mode === "daily" ? 8 : await playerSkill(g.player_id);
  return pickFromBank(g.level, { exclude: g.used_ids, playerId: g.mode === "daily" ? null : g.player_id, skill, avoidCategories: await recentCategories(g.used_ids) });
}

// ---------- views ----------

export function publicQuestion(g: GameRow, qr: QuestionRow): PublicQuestion {
  const st = g.q_state ?? {};
  return {
    id: qr.id,
    level: g.level,
    text: qr.text,
    options: qr.options,
    category: qr.category,
    removed: st.removed ?? [],
    timeLimit: timeLimit(g.level),
    frozen: !!st.frozen,
    doubleDip: st.doubleDip ?? "off",
    wrongGuess: st.wrongGuess ?? null,
    elapsedMs: g.asked_at ? Date.now() - new Date(g.asked_at).getTime() : 0,
  };
}

export async function gameView(g: GameRow): Promise<GameView> {
  const lifelines = Object.fromEntries(LIFELINES.map((l) => [l, !!g.lifelines?.[l]])) as Record<Lifeline, boolean>;
  let question: PublicQuestion | null = null;
  if (g.status === "active" && g.question_id && g.asked_at) {
    question = publicQuestion(g, await loadQuestion(g.question_id));
  }
  return { id: g.id, mode: g.mode, status: g.status, level: g.level, prize: g.prize_aed, lifelines, question, topic: g.topic ?? undefined, playerName: g.party_name ?? undefined };
}

// ---------- lifecycle ----------

export async function createGame(o: {
  mode: "classic" | "daily" | "custom" | "party";
  playerId: string | null;
  deviceId: string;
  plan?: number[] | null;
  dailyDate?: string | null;
  topic?: string | null;
  partyId?: string | null;
  partyName?: string | null;
}): Promise<GameRow> {
  const id = randomUUID();
  const rows = await q<GameRow>`
    INSERT INTO games (id, player_id, device_id, mode, q_plan, daily_date, topic, party_id, party_name, lifelines, q_state)
    VALUES (${id}, ${o.playerId}, ${o.deviceId}, ${o.mode}, ${o.plan ?? null}, ${o.dailyDate ?? null}, ${o.topic ?? null}, ${o.partyId ?? null}, ${o.partyName ?? null}, '{}'::jsonb, '{}'::jsonb)
    RETURNING *`;
  return rows[0];
}

/** Serve the question for the current level and start its clock. Idempotent if already served. */
export async function serveQuestion(g: GameRow): Promise<GameRow> {
  if (g.status !== "active") throw new GameError("Game is over");
  if (g.question_id && g.asked_at) return g;
  const qid = await chooseQuestion(g);
  const rows = await q<GameRow>`
    UPDATE games SET question_id = ${qid}, asked_at = now(), used_ids = array_append(used_ids, ${qid}), q_state = '{}'::jsonb
    WHERE id = ${g.id} RETURNING *`;
  return rows[0];
}

export type AnswerResult = {
  correct: boolean;
  retry?: boolean; // double dip: first miss forgiven
  correctIndex?: number;
  explanation?: string;
  status: GameView["status"];
  level: number; // level just played
  prize: number; // banked now
  safeHaven?: boolean;
  timedOut?: boolean;
  dragMs: number;
};

function suspenseDrag(level: number, timeMs: number, limit: number | null, switches: number): number {
  const base = level <= 5 ? 900 + level * 150 : level <= 10 ? 1800 + (level - 5) * 380 : level < 15 ? 3600 + (level - 10) * 600 : 7200;
  const slowness = limit ? Math.min(1, timeMs / (limit * 1000)) : Math.min(1, timeMs / 60000);
  const nerves = 0.85 + slowness * 0.35 + Math.min(0.3, switches * 0.06);
  return Math.round(base * nerves * (0.9 + Math.random() * 0.25));
}

export async function answer(g: GameRow, choice: number, client: { timeMs: number; switches: number; hovers?: Record<string, number>; timeout?: boolean }): Promise<AnswerResult> {
  if (g.status !== "active" || !g.question_id || !g.asked_at) throw new GameError("No question in play");
  if (!(choice >= 0 && choice <= 3)) throw new GameError("Pick A, B, C or D");
  const qr = await loadQuestion(g.question_id);
  const st: QState = g.q_state ?? {};
  if (st.removed?.includes(choice)) throw new GameError("That answer was removed");
  if (st.wrongGuess === choice) throw new GameError("You already tried that one");

  const limit = timeLimit(g.level);
  const serverMs = Date.now() - new Date(g.asked_at).getTime();
  const timedOut = !!limit && !st.frozen && (!!client.timeout || serverMs > limit * 1000 + TIME_GRACE_MS + 4000); // generous for cinematics + network
  const correct = !timedOut && choice === qr.correct_index;
  const timeMs = Math.max(0, Math.min(serverMs, client.timeMs || serverMs));
  const dragMs = suspenseDrag(g.level, timeMs, limit, client.switches);

  // Double dip: first wrong guess is forgiven
  if (!correct && !timedOut && st.doubleDip === "armed" && st.wrongGuess == null) {
    const nst = { ...st, wrongGuess: choice, doubleDip: "used" as const };
    await q`UPDATE games SET q_state = ${JSON.stringify(nst)}::jsonb WHERE id = ${g.id}`;
    return { correct: false, retry: true, status: "active", level: g.level, prize: g.prize_aed, dragMs: Math.round(dragMs * 0.6) };
  }

  const used = st.lifelinesUsed ?? [];
  await q`INSERT INTO game_answers (game_id, level, question_id, chosen_index, correct, time_ms, lifelines_used, hesitation)
          VALUES (${g.id}, ${g.level}, ${qr.id}, ${choice}, ${correct}, ${timeMs}, ${used}, ${JSON.stringify({ switches: client.switches, hovers: client.hovers ?? {} })}::jsonb)`;
  await recordQuestionStat(qr.id, correct);
  if (g.player_id) await updateSkill(g.player_id, effDifficulty(qr), correct);

  let status: GameView["status"] = "active";
  let prize = g.prize_aed;
  const level = g.level;
  if (correct) {
    prize = prizeFor(level);
    if (level === 15) status = "won";
  } else {
    prize = safetyNet(level);
    status = timedOut ? "timeout" : "lost";
  }
  const nextLevel = correct && level < 15 ? level + 1 : level;
  await q`UPDATE games SET status = ${status}, prize_aed = ${prize}, level = ${nextLevel},
            question_id = ${status === "active" ? null : g.question_id}, asked_at = ${status === "active" ? null : g.asked_at},
            total_ms = total_ms + ${timeMs}, ended_at = ${status === "active" ? null : new Date().toISOString()}
          WHERE id = ${g.id}`;
  return {
    correct,
    correctIndex: qr.correct_index,
    explanation: qr.explanation,
    status,
    level,
    prize,
    safeHaven: correct && (level === 5 || level === 10),
    timedOut,
    dragMs,
  };
}

export async function walkAway(g: GameRow) {
  if (g.status !== "active") throw new GameError("Game is over");
  const prize = prizeFor(g.level - 1);
  let correctIndex: number | undefined;
  let explanation: string | undefined;
  if (g.question_id && g.asked_at) {
    const qr = await loadQuestion(g.question_id);
    correctIndex = qr.correct_index;
    explanation = qr.explanation;
    await q`INSERT INTO game_answers (game_id, level, question_id, chosen_index, correct, time_ms, lifelines_used)
            VALUES (${g.id}, ${g.level}, ${qr.id}, null, null, ${Date.now() - new Date(g.asked_at).getTime()}, ${g.q_state?.lifelinesUsed ?? []})`;
  }
  await q`UPDATE games SET status = 'walked', prize_aed = ${prize}, ended_at = now() WHERE id = ${g.id}`;
  return { prize, correctIndex, explanation };
}

// ---------- lifelines ----------

function audiencePoll(correct: number, difficulty: number, removed: number[]): number[] {
  const live = [0, 1, 2, 3].filter((i) => !removed.includes(i));
  const d = Math.max(1, Math.min(15, difficulty));
  // share for the right answer falls from ~84% to ~30% across the ladder
  let right = 0.86 - (d - 1) * 0.04 + (Math.random() - 0.5) * 0.14;
  // on hard questions the room sometimes backs a wrong answer
  const misled = Math.random() < Math.max(0, (d - 7) * 0.045);
  const weights: Record<number, number> = {};
  const others = live.filter((i) => i !== correct);
  if (misled && others.length) {
    const decoy = others[Math.floor(Math.random() * others.length)];
    right = Math.min(right, 0.22 + Math.random() * 0.12);
    weights[decoy] = right + 0.08 + Math.random() * 0.2;
  }
  weights[correct] = Math.max(0.12, right);
  const rest = Math.max(0.02, 1 - Object.values(weights).reduce((a, b) => a + b, 0));
  const free = others.filter((i) => weights[i] == null);
  const raw = free.map(() => 0.3 + Math.random());
  const sum = raw.reduce((a, b) => a + b, 0) || 1;
  free.forEach((i, k) => (weights[i] = (rest * raw[k]) / sum));
  const total = live.reduce((a, i) => a + (weights[i] ?? 0), 0);
  const pct = [0, 0, 0, 0];
  live.forEach((i) => (pct[i] = Math.round(((weights[i] ?? 0) / total) * 100)));
  const drift = 100 - pct.reduce((a, b) => a + b, 0);
  pct[live[0]] += drift;
  return pct;
}

function pickAnswerFor(correct: number, p: number, removed: number[]) {
  const right = Math.random() < p;
  if (right) return { answer: correct, right };
  const wrong = [0, 1, 2, 3].filter((i) => i !== correct && !removed.includes(i));
  return { answer: wrong[Math.floor(Math.random() * wrong.length)] ?? correct, right: !wrong.length };
}

export async function useLifeline(g: GameRow, type: Lifeline, extra: { friendId?: string } = {}) {
  if (g.status !== "active" || !g.question_id || !g.asked_at) throw new GameError("No question in play");
  if (!LIFELINES.includes(type)) throw new GameError("Unknown lifeline");
  if (g.lifelines?.[type]) throw new GameError("Already used");
  const qr = await loadQuestion(g.question_id);
  const st: QState = { ...(g.q_state ?? {}) };
  const removed = st.removed ?? [];
  const d = effDifficulty(qr);
  let payload: any = {};
  let newQuestionId: number | null = null;

  switch (type) {
    case "fifty": {
      const wrong = [0, 1, 2, 3].filter((i) => i !== qr.correct_index && !removed.includes(i) && i !== st.wrongGuess);
      const keep = wrong[Math.floor(Math.random() * wrong.length)];
      const drop = wrong.filter((i) => i !== keep).slice(0, 2);
      st.removed = [...removed, ...drop];
      payload = { removed: st.removed };
      break;
    }
    case "audience": {
      st.audience = audiencePoll(qr.correct_index, d, [...removed, ...(st.wrongGuess != null ? [st.wrongGuess] : [])]);
      payload = { poll: st.audience };
      break;
    }
    case "phone": {
      const f = FRIENDS.find((x) => x.id === extra.friendId);
      if (!f) throw new GameError("Pick a friend to call");
      const p = friendKnows(f, qr.category, d);
      const pick = pickAnswerFor(qr.correct_index, p, [...removed, ...(st.wrongGuess != null ? [st.wrongGuess] : [])]);
      st.phone = { friendId: f.id, answer: pick.answer, confidence: statedConfidence(f.confidence, pick.right, p), until: Date.now() + 45_000, turns: 0 };
      st.frozen = st.frozen || false;
      payload = { friendId: f.id, seconds: 30 };
      break;
    }
    case "expert": {
      const p = expertKnows(d);
      const pick = pickAnswerFor(qr.correct_index, p, [...removed, ...(st.wrongGuess != null ? [st.wrongGuess] : [])]);
      const conf = Math.round(Math.max(35, Math.min(97, (pick.right ? 60 + p * 35 : 35 + p * 30) + (Math.random() - 0.5) * 10)));
      st.expert = { answer: pick.answer, confidence: conf };
      payload = { ready: true };
      break;
    }
    case "double": {
      st.doubleDip = "armed";
      payload = { armed: true };
      break;
    }
    case "freeze": {
      st.frozen = true;
      payload = { frozen: true };
      break;
    }
    case "swap": {
      const fresh = await chooseQuestion(g, { swap: true });
      newQuestionId = fresh;
      break;
    }
  }

  const lifelines = { ...(g.lifelines ?? {}), [type]: true };
  if (newQuestionId) {
    const nst: QState = { lifelinesUsed: [...(st.lifelinesUsed ?? []), "swap"], swaps: (st.swaps ?? 0) + 1 };
    const rows = await q<GameRow>`UPDATE games SET lifelines = ${JSON.stringify(lifelines)}::jsonb, question_id = ${newQuestionId}, asked_at = now(),
                                   used_ids = array_append(used_ids, ${newQuestionId}), q_state = ${JSON.stringify(nst)}::jsonb
                                   WHERE id = ${g.id} RETURNING *`;
    const ng = rows[0];
    return { game: ng, payload: { question: publicQuestion(ng, await loadQuestion(newQuestionId)) } };
  }
  st.lifelinesUsed = [...(st.lifelinesUsed ?? []), type];
  // the clock pauses while a lifeline plays out (client adds the same seconds)
  const bonus = LIFELINE_BONUS_S[type] ?? 0;
  const rows = await q<GameRow>`UPDATE games SET lifelines = ${JSON.stringify(lifelines)}::jsonb, q_state = ${JSON.stringify(st)}::jsonb,
                                asked_at = asked_at + make_interval(secs => ${bonus}) WHERE id = ${g.id} RETURNING *`;
  return { game: rows[0], payload };
}

// ---------- global learning ----------

const P_TO_D: [number, number][] = [
  [0.95, 1], [0.9, 2], [0.8, 3], [0.7, 4], [0.6, 5], [0.5, 6], [0.4, 7], [0.33, 8], [0.25, 9], [0.2, 10], [0.15, 11], [0.11, 12], [0.085, 13], [0.05, 14], [0.0, 15],
];

export function difficultyFromRate(p: number) {
  for (let i = 0; i < P_TO_D.length - 1; i++) {
    const [p1, d1] = P_TO_D[i];
    const [p2, d2] = P_TO_D[i + 1];
    if (p >= p2) return d1 + ((p1 - p) / (p1 - p2 || 1)) * (d2 - d1) * (p <= p1 ? 1 : 0);
  }
  return 15;
}

async function recordQuestionStat(id: number, correct: boolean) {
  const r = await q<{ times_shown: number; times_correct: number; difficulty: number }>`
    UPDATE questions SET times_shown = times_shown + 1, times_correct = times_correct + ${correct ? 1 : 0}
    WHERE id = ${id} RETURNING times_shown, times_correct, difficulty`;
  const s = r[0];
  if (s && s.times_shown >= 6) {
    const empirical = difficultyFromRate(s.times_correct / s.times_shown);
    const prior = 10; // weight of the writer's estimate, in plays
    const cal = (s.difficulty * prior + empirical * s.times_shown) / (prior + s.times_shown);
    await q`UPDATE questions SET calibrated_difficulty = ${Math.round(cal * 100) / 100} WHERE id = ${id}`;
  }
}

async function updateSkill(playerId: string, d: number, correct: boolean) {
  const s = await playerSkill(playerId);
  const ns = Math.max(2, Math.min(16, s + 0.45 * ((correct ? 1 : 0) - pCorrect(s, d))));
  await q`INSERT INTO player_memory (player_id, skill_rating) VALUES (${playerId}, ${ns})
          ON CONFLICT (player_id) DO UPDATE SET skill_rating = ${ns}, updated_at = now()`;
}

export { LADDER };
