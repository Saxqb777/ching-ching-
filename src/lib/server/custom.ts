import "server-only";
import { q } from "./db";
import { claude, MODELS, jsonCall } from "./ai";
import { logSpend } from "./spend";
import { randomUUID } from "node:crypto";

const DIFFS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 3, 6, 9, 11, 13];

const GEN_SYSTEM = `You write questions for "Who Will Be Ching Ching", a TV-style quiz with a AED 1,000,000 top prize, played by adults in the UAE. A player has chosen a custom topic and needs a full 15-step game on it, plus spares.

Rules for every question:
- Exactly ONE indisputable, verifiable correct answer. Skip anything disputed, vague, or time-sensitive (no "current", no records that can change, nothing after 2024).
- Three plausible wrong answers of the same type and similar length.
- Question <= 170 characters, answers <= 46 characters, plain text, no emojis.
- Explanation: 1-2 sentences (<= 200 characters) confirming the answer with one interesting extra fact.
- Difficulty 1 = almost everyone knows; 8 = enthusiasts; 15 = deep expert detail. Hit each requested difficulty honestly.
- Stay on the player's topic. If the topic is too narrow for 20 questions, widen gently to closely related ground.
- Refuse (ok=false, with a short friendly reason) if the topic is hateful, sexual, about a private person, or political/sectarian in a way unsuitable for a family show in the UAE.`;

const GEN_SCHEMA = {
  type: "object",
  properties: {
    ok: { type: "boolean" },
    reason: { type: "string" },
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          difficulty: { type: "integer" },
          question: { type: "string" },
          correct_answer: { type: "string" },
          wrong_answers: { type: "array", items: { type: "string" } },
          explanation: { type: "string" },
        },
        required: ["difficulty", "question", "correct_answer", "wrong_answers", "explanation"],
        additionalProperties: false,
      },
    },
  },
  required: ["ok", "reason", "questions"],
  additionalProperties: false,
};

const CHECK_SYSTEM = `You are the strict fact-checker for a quiz show with a AED 1,000,000 prize. You get one multiple-choice question (A-D) and are NOT told the intended answer. Solve it yourself, then judge whether exactly one option is defensibly correct and the fact is stable (not time-sensitive). Confidence 0-100 that your option is right and the only defensible one; say UNSURE if you don't know. Return JSON.`;
const CHECK_SCHEMA = {
  type: "object",
  properties: { answer: { type: "string", enum: ["A", "B", "C", "D", "UNSURE"] }, confidence: { type: "integer" }, single_defensible_answer: { type: "boolean" }, time_sensitive: { type: "boolean" } },
  required: ["answer", "confidence", "single_defensible_answer", "time_sensitive"],
  additionalProperties: false,
};

function shuffle<T>(a: T[]) {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [b[i], b[j]] = [b[j], b[i]];
  }
  return b;
}

type Gen = { ok: boolean; reason: string; questions: { difficulty: number; question: string; correct_answer: string; wrong_answers: string[]; explanation: string }[] };

/** Generate, fact-check and store a 15-step custom game. Returns the plan (15 ids + spares). */
export async function buildCustomGame(topic: string, playerId: string | null, onStage?: (s: string) => void): Promise<{ plan: number[]; kept: number } | { error: string }> {
  onStage?.("writing");
  const gen = await claude().messages.create({
    model: MODELS.strong,
    max_tokens: 16000,
    thinking: { type: "adaptive" },
    output_config: { effort: "low", format: { type: "json_schema", schema: GEN_SCHEMA } },
    system: GEN_SYSTEM,
    messages: [{ role: "user", content: `Topic: ${topic}\nWrite ${DIFFS.length} questions with these difficulties, in this order: ${DIFFS.join(", ")}.` }],
  } as any);
  await logSpend("custom_topic", MODELS.strong, gen.usage as any, topic, playerId);
  const text = (gen.content as any[]).filter((b) => b.type === "text").map((b) => b.text).join("");
  let g: Gen;
  try {
    g = JSON.parse(text);
  } catch {
    return { error: "The writers' room choked on that topic. Try wording it differently." };
  }
  if (!g.ok || !g.questions?.length) return { error: g.reason || "That topic can't be played. Try another." };

  const cand = g.questions
    .filter((x) => x.wrong_answers?.length === 3 && new Set([x.correct_answer, ...x.wrong_answers].map((s) => s.trim().toLowerCase())).size === 4)
    .map((x) => {
      const options = shuffle([x.correct_answer.trim(), ...x.wrong_answers.map((s) => s.trim())]);
      return { ...x, options, correct: options.indexOf(x.correct_answer.trim()) };
    });

  onStage?.("checking");
  const checks = await Promise.all(
    cand.map((c) =>
      jsonCall<{ answer: string; confidence: number; single_defensible_answer: boolean; time_sensitive: boolean }>({
        model: MODELS.strong,
        system: CHECK_SYSTEM,
        user: `Topic: ${topic}\nQuestion: ${c.question}\nA) ${c.options[0]}\nB) ${c.options[1]}\nC) ${c.options[2]}\nD) ${c.options[3]}`,
        schema: CHECK_SCHEMA,
        maxTokens: 4000,
        purpose: "custom_topic",
        ref: topic,
        playerId,
      }),
    ),
  );
  const passed = cand.filter((c, i) => {
    const v = checks[i];
    return v && "ABCD".indexOf(v.answer) === c.correct && v.confidence >= 88 && v.single_defensible_answer && !v.time_sensitive;
  });
  if (passed.length < 10) return { error: "Not enough rock-solid facts on that topic survived the fact-check. Try something a little broader." };

  onStage?.("minting");
  const batch = randomUUID().slice(0, 8);
  const ids: { id: number; d: number }[] = [];
  for (const c of passed) {
    const r = await q<{ id: number }>`
      INSERT INTO questions (text, options, correct_index, difficulty, category, subtopic, explanation, status, source, topic, norm_hash, gen_custom_id)
      VALUES (${c.question.trim()}, ${JSON.stringify(c.options)}::jsonb, ${c.correct}, ${Math.max(1, Math.min(15, c.difficulty | 0))}, 'Custom', ${topic.slice(0, 60)}, ${c.explanation.trim()},
              'verified', 'custom', ${topic}, ${"custom-" + batch + "-" + randomUUID()}, ${"custom-" + batch})
      RETURNING id`;
    ids.push({ id: r[0].id, d: c.difficulty });
  }
  // assign one per level: closest difficulty, ascending
  const pool = [...ids].sort((a, b) => a.d - b.d);
  const plan: number[] = [];
  for (let level = 1; level <= 15; level++) {
    let best = -1;
    let bestGap = 99;
    pool.forEach((p, i) => {
      const gap = Math.abs(p.d - level);
      if (gap < bestGap) {
        bestGap = gap;
        best = i;
      }
    });
    if (best >= 0 && bestGap <= 3) plan.push(pool.splice(best, 1)[0].id);
    else {
      // fill from the general bank at this level
      const r = await q<{ id: number }>`SELECT id FROM questions WHERE status='verified' AND source='bank' AND difficulty = ${level} ORDER BY random() LIMIT 1`;
      plan.push(r[0].id);
    }
  }
  return { plan: [...plan, ...pool.map((p) => p.id)], kept: passed.length };
}
