import { fail, body, owner, aiGuard, textStream, json } from "@/lib/server/http";
import { loadGame, loadQuestion, type QuestionRow } from "@/lib/server/game";
import { memorySummary, rivals, lastFallLevel } from "@/lib/server/memory";
import { buildHostMessage, fallbackLine, styleWeights, pickStyle, decideMindGame, recordLine, type HostCtx, type Moment } from "@/lib/server/host";
import { streamText, MODELS } from "@/lib/server/ai";
import { q } from "@/lib/server/db";
import type { Lifeline } from "@/lib/ladder";

export const maxDuration = 30;

const MOMENTS: Moment[] = ["intro", "question", "nudge", "pick", "suspense", "reveal", "lifeline", "walk", "safe", "million", "end", "retry"];

export async function POST(req: Request) {
  try {
    const b = await body<{ gameId: string; moment: Moment; choice?: number; timeMs?: number; switches?: number; hovers?: Record<string, number>; nerve?: number; lifeline?: Lifeline; lifelinesThisQ?: string[] }>(req);
    if (!MOMENTS.includes(b.moment)) return json({ error: "bad moment" }, 400);
    const o = await owner();
    const g = await loadGame(b.gameId, o);
    const sw = await styleWeights();

    let qr: QuestionRow | null = null;
    let level = g.level;
    let result: HostCtx["result"];
    if (["reveal", "walk", "safe", "million", "end"].includes(b.moment)) {
      const a = (await q<{ level: number; question_id: number; correct: boolean | null }>`SELECT level, question_id, correct FROM game_answers WHERE game_id = ${g.id} ORDER BY id DESC LIMIT 1`)[0];
      if (a) {
        qr = await loadQuestion(a.question_id);
        level = a.level;
        result = { correct: !!a.correct, correctIndex: qr.correct_index, prize: g.prize_aed, status: g.status, timedOut: g.status === "timeout" };
      }
    } else if (g.question_id && g.asked_at) {
      qr = await loadQuestion(g.question_id);
    }

    const nerve = Math.max(0, Math.min(1, Number(b.nerve) || 0));
    const mindGame = b.moment === "pick" ? decideMindGame(level, nerve) : false;
    const [memory, rv, lastFall] = await Promise.all([memorySummary(g.player_id), rivals(g.player_id), b.moment === "intro" ? lastFallLevel(g.player_id, o.deviceId) : Promise.resolve(null)]);
    const style = pickStyle(sw.weights, b.moment, mindGame);
    const ctx: HostCtx = {
      moment: b.moment,
      playerName: g.party_name ?? o.player?.name ?? null,
      memory: g.party_name ? null : memory,
      rivals: g.party_name ? [] : rv,
      bestStyles: sw.best,
      style,
      level,
      prize: g.prize_aed,
      mode: g.mode,
      topic: g.topic,
      category: qr?.category,
      question: qr?.text,
      options: qr?.options,
      pickedOption: b.moment === "pick" && b.choice != null ? Number(b.choice) : null,
      behaviour: { timeMs: b.timeMs, switches: b.switches, hovers: b.hovers, nerve, lifelinesThisQ: b.lifelinesThisQ },
      result,
      lifeline: b.lifeline,
      mindGame,
      lastFall,
    };
    const headers = { "x-host-style": style, "x-mind-game": mindGame ? "1" : "0" };
    const allowed = await aiGuard("host", o.deviceId, 40, 700);
    if (!allowed) return textStream(new Response(fallbackLine(ctx)).body!, headers);
    const m = buildHostMessage(ctx);
    const stream = streamText({
      model: MODELS.host,
      system: m.system,
      messages: [{ role: "user", content: m.user }],
      maxTokens: m.maxTokens,
      purpose: "host",
      ref: g.id,
      playerId: o.playerId,
      fallback: () => fallbackLine(ctx),
      onDone: (full) => recordLine(style, b.moment, full, g.id),
    });
    return textStream(stream, headers);
  } catch (e) {
    return fail(e);
  }
}
