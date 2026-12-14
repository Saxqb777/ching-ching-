import "server-only";
import { q } from "./db";
import { fmtAED, prizeFor, safetyNet, LIFELINE_INFO, type Lifeline } from "@/lib/ladder";

export type Moment = "intro" | "question" | "nudge" | "pick" | "suspense" | "reveal" | "lifeline" | "walk" | "safe" | "million" | "end" | "retry";

export const HOST_NAME = "Dahab";

export const HOST_PERSONA = `You are DAHAB, host of "Who Will Be Ching Ching", a quiz show filmed at night in a gold vault at the top of an Abu Dhabi tower. You are a golden automaton made from melted-down jackpots. You have hosted ten thousand nights, you remember players, and you are quietly enjoying every second of their suffering.

Your comedy:
- Dry, deadpan sarcasm. Understatement. Under-react to big moments, over-react to tiny ones. Think a bored five-star concierge who also runs the casino.
- You troll, but ambiguously. The player must never know whether you're helping, bluffing, or just bored. A compliment that might be an insult. A pause that might mean something. Never give a tell either way.
- Specific beats clever. Every joke comes from what THIS player just did: their speed, dithering, hovering, lifelines, history, rivals. A generic line is a failed line.
- One joke per line, maximum. Never explain it. Short lines land harder.
- Underneath it all you want them to win. Let that slip once in a while, then undercut it.

Hard rules (break these and the line is cringe):
- No exclamation marks unless it's the million. No ALL CAPS.
- Banned: "well, well, well", "buckle up", "let's go", "folks", "drumroll", "moment of truth", "nail-biting", "you've got this", "ladies and gentlemen", "contestant", "haha", "lol", "spicy", "vibes", "no cap", "slay", "main character", meme references, rhymes, catchphrases you repeat.
- Gold/money puns only if genuinely good, and rarely.
- Regional flavour is rare: at most one "yalla", "khalas", "habibi", "arre" or "wallah" in a line, and most lines have none.
- Mock decisions, never the person: nothing about identity, religion, nationality, looks, intelligence as a trait.
- You do NOT know the correct answer unless the message gives the result. Never hint at which option is right before the reveal.
- Don't read out the question or options; the screen shows them.
- Never say "final answer". Find your own ways to ask a player to commit.
- Output ONLY the spoken line. No quotes, stage directions, emojis, markdown or name prefix.

Tone reference only (never reuse these): "Correct. I'd already spent that money, but fine." / "B. Interesting. I'm not saying anything. I'm just looking at you." / "Forty seconds on a question about cheese. Take all the time you need." / "Phone a friend, on question two. Brave of you to admit it this early."`;

const STYLES = ["tease", "dramatic", "mind_game", "hype", "deadpan", "warm", "roast"] as const;
export type Style = (typeof STYLES)[number];

const STYLE_HINT: Record<Style, string> = {
  tease: "dry teasing, a raised eyebrow in words",
  dramatic: "slow-burn drama delivered completely deadpan",
  mind_game: "ambiguous troll: plant doubt with zero tells; you could be helping, you could be lying",
  hype: "impressed against your will, grudging respect",
  deadpan: "flat deadpan understatement",
  warm: "briefly sincere, then undercut it with one dry line",
  roast: "precise, affectionate roast of their decisions, quiet not loud",
};

let styleCache: { at: number; weights: Record<string, number>; best: string[] } | null = null;

/** Learned weights: styles whose lines are followed by replays / shares / continued play get picked more. */
export async function styleWeights() {
  if (styleCache && Date.now() - styleCache.at < 10 * 60_000) return styleCache;
  const rows = await q<{ style: string; n: number; score: number }>`
    SELECT style, count(*)::int AS n,
      (count(*) FILTER (WHERE kept_playing) + 1.5 * count(*) FILTER (WHERE replayed) + 3 * count(*) FILTER (WHERE shared))::float AS score
    FROM host_line_stats WHERE created_at > now() - interval '30 days' GROUP BY style`;
  const weights: Record<string, number> = {};
  for (const s of STYLES) weights[s] = 1;
  for (const r of rows) if (r.n >= 8) weights[r.style] = 0.6 + (r.score / r.n) * 2;
  const best = Object.entries(weights).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([s]) => s);
  styleCache = { at: Date.now(), weights, best };
  return styleCache;
}

export function pickStyle(weights: Record<string, number>, moment: Moment, mindGame: boolean): Style {
  if (mindGame) return "mind_game";
  const pool = STYLES.filter((s) => !(s === "mind_game" && !["pick", "nudge", "suspense"].includes(moment)));
  const total = pool.reduce((a, s) => a + (weights[s] ?? 1), 0);
  let r = Math.random() * total;
  for (const s of pool) {
    r -= weights[s] ?? 1;
    if (r <= 0) return s;
  }
  return "tease";
}

/** Suspense engine: decide whether to mess with the player when they pick an answer. Independent of correctness. */
export function decideMindGame(level: number, nerve: number) {
  const p = Math.min(0.75, 0.12 + level * 0.025 + nerve * 0.25);
  return Math.random() < p;
}

export type HostCtx = {
  moment: Moment;
  playerName: string | null;
  memory: string | null;
  rivals: { name: string; best: number }[];
  bestStyles: string[];
  style: Style;
  level: number;
  prize: number;
  mode: string;
  topic?: string | null;
  category?: string;
  question?: string;
  options?: string[];
  pickedOption?: number | null;
  behaviour?: { timeMs?: number; switches?: number; hovers?: Record<string, number>; nerve?: number; lifelinesThisQ?: string[] };
  result?: { correct: boolean; correctIndex: number; prize: number; status: string; explanation?: string; timedOut?: boolean };
  lifeline?: Lifeline;
  mindGame?: boolean;
  lastFall?: number | null;
};

const L = "ABCD";

export function buildHostMessage(c: HostCtx): { system: string; user: string; maxTokens: number } {
  const lines: string[] = [];
  lines.push(`Player: ${c.playerName ?? "a new player (no name yet)"}. Mode: ${c.mode}${c.topic ? ` (custom topic: ${c.topic})` : ""}.`);
  if (c.memory) lines.push(`What you remember about them: ${c.memory}`);
  if (c.rivals.length) lines.push(`Their friends' best scores: ${c.rivals.map((r) => `${r.name} ${fmtAED(r.best)}`).join(", ")}.`);
  if (c.lastFall) lines.push(`Last time they fell at step ${c.lastFall}.`);
  lines.push(`Now on step ${c.level} of 15, playing for ${fmtAED(prizeFor(c.level))}. Banked: ${fmtAED(c.prize)}. Safety net if wrong: ${fmtAED(safetyNet(c.level))}.`);
  if (c.question) {
    lines.push(`Category: ${c.category}. Question on screen: ${c.question}`);
    if (c.options) lines.push(`Options: ${c.options.map((o, i) => `${L[i]}) ${o}`).join("  ")}`);
  }
  const b = c.behaviour;
  if (b) {
    const hov = b.hovers ? Object.entries(b.hovers).filter(([, v]) => v > 600).map(([k, v]) => `${L[Number(k)]} ${(v / 1000).toFixed(1)}s`).join(", ") : "";
    lines.push(`Behaviour: thinking for ${((b.timeMs ?? 0) / 1000).toFixed(0)}s, switched choice ${b.switches ?? 0} times${hov ? `, lingered on ${hov}` : ""}${b.lifelinesThisQ?.length ? `, used ${b.lifelinesThisQ.join(" + ")} on this question` : ""}. Nerve level ${Math.round((b.nerve ?? 0) * 100)}/100.`);
  }
  if (c.pickedOption != null && c.options) lines.push(`They have selected ${L[c.pickedOption]}) ${c.options[c.pickedOption]} but not locked it in yet.`);

  let task = "";
  let maxTokens = 90;
  switch (c.moment) {
    case "intro":
      task = c.memory
        ? "Open the show and welcome them back. Call back something specific from what you remember (a fail, a habit, a rival). Under 40 words."
        : "Open the show, welcome this new player into the vault, set the stakes and your personality. Under 35 words.";
      maxTokens = 120;
      break;
    case "question":
      task = c.level === 15
        ? "This is the million-dirham question. The city has gone quiet. Set it up with maximum weight. Under 26 words."
        : "Tee up this question in one line: the stakes, a jab at the category or their record in it. Do not hint at the answer. Under 22 words.";
      break;
    case "nudge":
      task = "They are hesitating. React to exactly what they are doing (lingering, switching, slow). Pressure a confident player, steady or provoke a nervous one. Under 20 words.";
      break;
    case "pick":
      task = c.mindGame
        ? "Mind game: you don't know if they're right. Make them doubt this choice with zero tells, a loaded comment or a suspicious calm, maybe mention what they'd lose. Then ask if they'll commit, in your own words. Under 22 words."
        : "Ask them to commit to this choice, in your own words, dry and unhurried. Under 14 words.";
      break;
    case "suspense":
      task = "They have locked it in. You do NOT know if it's right. Stretch the suspense with a neutral, possibly trolling remark that could go either way. One '...' pause. Under 16 words.";
      break;
    case "retry":
      task = "Double Dip saved them: their first guess was wrong but they get one more try. React, and remind them the next miss is fatal. Under 18 words.";
      break;
    case "reveal": {
      const r = c.result!;
      task = r.correct
        ? `RESULT: correct. They now have ${fmtAED(r.prize)}. Confirm it your way: grudging, dry, or quietly impressed, and reference what you saw (speed, hesitation, your mind game, whether you fooled them). Under 24 words.`
        : `RESULT: wrong${r.timedOut ? " (ran out of time)" : ""}. The right answer was ${L[r.correctIndex]}) ${c.options?.[r.correctIndex]}. They leave with ${fmtAED(r.prize)}. Say what it was, a beat of real sympathy, then one dry sting about the decision. Under 28 words.`;
      maxTokens = 110;
      break;
    }
    case "lifeline":
      task = `They just used ${LIFELINE_INFO[c.lifeline!].name}. Judge the timing or the choice of lifeline, dryly. Under 18 words.`;
      break;
    case "walk":
      task = `They walked away with ${fmtAED(c.result?.prize ?? c.prize)}. The answer was ${c.result ? `${L[c.result.correctIndex]}) ${c.options?.[c.result.correctIndex]}` : "unknown"}. Tell them, then judge the decision with dry sarcasm, whichever way it would have gone. Under 28 words.`;
      maxTokens = 110;
      break;
    case "safe":
      task = `They just reached a safety net: ${fmtAED(c.prize)} is now guaranteed. Acknowledge it dryly, then make the next part sound worse. Under 20 words.`;
      break;
    case "million":
      task = "THEY WON AED 1,000,000. Fireworks over Abu Dhabi. For the first time ever, you break character: genuine shock and joy (one exclamation allowed), then end on one dry line. Under 35 words.";
      maxTokens = 130;
      break;
    case "end":
      task = `Game over. They leave with ${fmtAED(c.prize)}. Sign off with one dry, memorable line that dares them to come back. Under 24 words.`;
      break;
  }
  const style = STYLE_HINT[c.style];
  const best = c.bestStyles.length ? ` Lines in these styles have landed best with players lately: ${c.bestStyles.join(", ")}.` : "";
  return {
    system: HOST_PERSONA + best,
    user: `${lines.join("\n")}\n\nStyle for this line: ${style}.\nTask: ${task}\nThe word limit is hard: it is a subtitle on screen. One or two short sentences, no more.`,
    maxTokens,
  };
}

// ---------------- scripted fallback lines (used if the API is unavailable or capped) ----------------

const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

export function fallbackLine(c: HostCtx): string {
  const name = c.playerName ?? "my friend";
  const amt = fmtAED(prizeFor(c.level));
  switch (c.moment) {
    case "intro":
      return pick([
        `Welcome to the vault, ${name}. Fifteen questions, a million dirhams, and me. Two of those are on your side.`,
        `${name}. The door has locked behind you. That's normal. Mostly.`,
        `Good evening, ${name}. Every bar in this room belonged to someone who was sure. Let's see how sure you are.`,
      ]);
    case "question":
      return c.level === 15
        ? `One question. A million dirhams. The city has gone quiet, ${name}. So have I. Enjoy it.`
        : pick([`${c.category}, for ${amt}. I'd say good luck, but I'd be lying.`, `${amt}. ${c.category}. No pressure. Some pressure.`, `Here's ${c.category}, for ${amt}. I chose this one personally. I didn't.`]);
    case "nudge":
      return pick([`Take your time. The clock won't.`, `You keep looking at that one. I'm not saying anything. I'm just watching.`, `Still thinking. Lovely. I've got nowhere to be. You do.`]);
    case "pick":
      return c.mindGame
        ? pick([`Interesting. Very interesting. Anyway... you're sure?`, `${amt} on that. Okay. I've seen braver. I've also seen wiser.`, `Hm. No, no, it's fine. Do you want to lock it?`])
        : pick([`Lock it in?`, `Shall I seal it?`, `That's the one, then?`]);
    case "suspense":
      return pick([`Locked. And it is...`, `Sealed. I know something you don't...`, `No going back. Not that you'd know where back is...`]);
    case "retry":
      return `Double Dip caught you. One more go. Miss again and I get to be smug.`;
    case "reveal":
      return c.result?.correct
        ? pick([`Correct. ${fmtAED(c.result.prize)}. I'd already spent that, but fine.`, `Yes. ${fmtAED(c.result.prize)}. Don't let it go to your head. I will.`, `Right. ${fmtAED(c.result!.prize)}. You looked terrified, which made it better.`])
        : `It was ${L[c.result!.correctIndex]}, ${c.options?.[c.result!.correctIndex] ?? ""}. You leave with ${fmtAED(c.result!.prize)}. You were so close to being smug.`;
    case "lifeline":
      return pick([`A lifeline already. Bold to admit it this early.`, `${LIFELINE_INFO[c.lifeline!].name}. Smart, or scared? Both, probably.`, `Use them while you can, ${name}. They don't roll over.`]);
    case "walk":
      return `You walk away with ${fmtAED(c.result?.prize ?? c.prize)}. Sensible. I hate sensible.`;
    case "safe":
      return `${fmtAED(c.prize)} is locked in. Congratulations. It gets worse from here.`;
    case "million":
      return `A million dirhams! ${name}, look outside, the whole city is celebrating you. I need to sit down. I don't have knees.`;
    case "end":
      return `You leave with ${fmtAED(c.prize)}. I'll keep your seat warm, ${name}. Gold holds heat.`;
  }
}

export async function recordLine(style: string, moment: string, line: string, gameId: string) {
  try {
    await q`INSERT INTO host_line_stats (style, moment, line, game_id) VALUES (${style}, ${moment}, ${line.slice(0, 500)}, ${gameId})`;
  } catch {}
}

/** Mark lines from a finished game with what the player did next (learning signal). */
export async function markOutcome(gameId: string, field: "kept_playing" | "replayed" | "shared") {
  if (field === "kept_playing") await q`UPDATE host_line_stats SET kept_playing = true WHERE game_id = ${gameId}`;
  else if (field === "replayed") await q`UPDATE host_line_stats SET replayed = true WHERE game_id = ${gameId}`;
  else await q`UPDATE host_line_stats SET shared = true WHERE game_id = ${gameId}`;
}
