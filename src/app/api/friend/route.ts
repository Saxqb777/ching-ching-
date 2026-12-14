import { fail, body, owner, aiGuard, textStream, json } from "@/lib/server/http";
import { loadGame, loadQuestion, effDifficulty, GameError } from "@/lib/server/game";
import { FRIENDS } from "@/lib/server/personas";
import { streamText, MODELS } from "@/lib/server/ai";
import { q } from "@/lib/server/db";

export const maxDuration = 30;
const L = "ABCD";

export async function POST(req: Request) {
  try {
    const b = await body<{ gameId: string; history?: { who: "you" | "friend"; text: string }[] }>(req);
    const o = await owner();
    const g = await loadGame(b.gameId, o);
    const ph = g.q_state?.phone;
    if (!ph || !g.question_id) throw new GameError("No call in progress");
    if (Date.now() > ph.until) return json({ error: "The line went dead. Call over." }, 410);
    if (ph.turns >= 4) return json({ error: "Your friend hung up." }, 410);
    await q`UPDATE games SET q_state = jsonb_set(q_state, '{phone,turns}', to_jsonb(${ph.turns + 1}::int)) WHERE id = ${g.id}`;
    const f = FRIENDS.find((x) => x.id === ph.friendId)!;
    const qr = await loadQuestion(g.question_id);
    const removed: number[] = g.q_state?.removed ?? [];
    const opts = qr.options.map((t, i) => (removed.includes(i) ? null : `${L[i]}) ${t}`)).filter(Boolean).join("  ");
    const hist = (b.history ?? []).slice(-6).map((h) => `${h.who === "you" ? "Player" : f.name}: ${h.text.slice(0, 300)}`).join("\n");
    const system = `${f.voice}

You are on a 30-second Phone-a-Friend call on the quiz show "Who Will Be Ching Ching". The player is reading you a question for real money. Stay fully in character.
Your belief (this is what you genuinely think, even if it is wrong): the answer is ${L[ph.answer]}) ${qr.options[ph.answer]}, and your confidence is about ${ph.confidence}%.
- Say your answer clearly as a letter and the option text, and your confidence in your own style (your style may exaggerate or understate it, but keep the number around ${ph.confidence}%).
- Give a quick, in-character reason (true-sounding memories, associations). Do not mention being an AI, scripts, or percentages being assigned to you.
- Keep it spoken and short: two or three short sentences, under 35 words. The clock is running. No emojis, no stage directions, no name prefix.
- If the player pushes back, react in character but stick to your answer unless your confidence is under 50%, in which case you may waver.`;
    const user = `Question (${qr.category}, worth real money): ${qr.text}\nOptions: ${opts}\n${hist ? `\nCall so far:\n${hist}\n\nReply to the player's last message.` : "\nThe player has just read you the question. Answer now."}`;
    const allowed = await aiGuard("friend", o.deviceId, 12, 80);
    const fallback = () => (f.confidence === "over" || f.confidence === "loud" ? `It's ${L[ph.answer]}, ${qr.options[ph.answer]}. Trust me, ${ph.confidence} percent. Go!` : `Okay... I think it's ${L[ph.answer]}, ${qr.options[ph.answer]}. Maybe ${ph.confidence} percent sure? Don't blame me.`);
    if (!allowed) return textStream(new Response(fallback()).body!);
    return textStream(streamText({ model: MODELS.host, system, messages: [{ role: "user", content: user }], maxTokens: 110, purpose: "friend", ref: g.id, playerId: o.playerId, fallback }), { "x-friend": f.id, "x-difficulty": String(effDifficulty(qr)) });
  } catch (e) {
    return fail(e);
  }
}
