import { fail, body, owner, aiGuard, textStream } from "@/lib/server/http";
import { loadGame, loadQuestion, GameError } from "@/lib/server/game";
import { EXPERT } from "@/lib/server/personas";
import { streamText, MODELS } from "@/lib/server/ai";

export const maxDuration = 30;
const L = "ABCD";

export async function POST(req: Request) {
  try {
    const b = await body<{ gameId: string }>(req);
    const o = await owner();
    const g = await loadGame(b.gameId, o);
    const ex = g.q_state?.expert;
    if (!ex || !g.question_id) throw new GameError("Ask the Expert first");
    const qr = await loadQuestion(g.question_id);
    const removed: number[] = g.q_state?.removed ?? [];
    const live = qr.options.map((t, i) => (removed.includes(i) ? null : `${L[i]}) ${t}`)).filter(Boolean).join("\n");
    const system = `${EXPERT.voice}
You are the in-studio expert on the quiz show "Who Will Be Ching Ching". Your considered view (treat it as your genuine conclusion) is that the answer is ${L[ex.answer]}) ${qr.options[ex.answer]}, with ${ex.confidence}% confidence.
Write 2-4 short sentences of reasoning that eliminate other options and land on your answer, then a final line exactly in the form: "My answer: ${L[ex.answer]}. Confidence: ${ex.confidence}%."
Plain text, under 80 words, no markdown, no emojis. Never mention being assigned an answer.`;
    const fallback = () => `Weighing the options, ${L[ex.answer]} fits best with what I know, though I can't rule everything out.\nMy answer: ${L[ex.answer]}. Confidence: ${ex.confidence}%.`;
    const allowed = await aiGuard("expert", o.deviceId, 6, 40);
    if (!allowed) return textStream(new Response(fallback()).body!);
    return textStream(streamText({ model: MODELS.expert, system, messages: [{ role: "user", content: `Category: ${qr.category}\nQuestion: ${qr.text}\n${live}` }], maxTokens: 220, purpose: "expert", ref: g.id, playerId: o.playerId, fallback }), { "x-expert-answer": String(ex.answer), "x-expert-confidence": String(ex.confidence) });
  } catch (e) {
    return fail(e);
  }
}
