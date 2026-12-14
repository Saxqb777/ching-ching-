// Shared helpers for the question-bank pipeline (runs from a dev machine, not Vercel).
import Anthropic from "@anthropic-ai/sdk";
import { neon } from "@neondatabase/serverless";
import { createHash } from "node:crypto";

export const sql = neon(process.env.DATABASE_URL!);

// Always talk to the public API directly (ignore any proxy base URL in the shell).
export const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
  baseURL: "https://api.anthropic.com",
});

export const GEN_MODEL = "claude-opus-5-5";
export const CHECK_MODEL = "claude-opus-5-5";
export const SPEND_CAP_USD = 50;

// USD per million tokens (standard). Batch = 50% of these.
const PRICES: Record<string, { in: number; out: number; cacheRead: number }> = {
  "claude-opus-5-5": { in: 4, out: 20, cacheRead: 0.2 },
  "claude-fable-5-2": { in: 8, out: 40, cacheRead: 0.2 },
  "claude-sonnet-5-5": { in: 2, out: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5, cacheRead: 0.01 },
};

export type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

export function costUsd(model: string, u: Usage, isBatch: boolean): number {
  const p = PRICES[model];
  if (!p) throw new Error(`no price for ${model}`);
  const mult = isBatch ? 0.5 : 1;
  const cw = u.cache_creation_input_tokens ?? 0;
  const cr = u.cache_read_input_tokens ?? 0;
  return (
    mult *
    ((u.input_tokens * p.in + cw * p.in * 2 + cr * p.cacheRead + u.output_tokens * p.out) / 1e6)
  );
}

export async function logSpend(
  purpose: string,
  model: string,
  u: Usage,
  isBatch: boolean,
  ref?: string,
) {
  const c = costUsd(model, u, isBatch);
  await sql`INSERT INTO api_spend (purpose, model, is_batch, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, ref)
            VALUES (${purpose}, ${model}, ${isBatch}, ${u.input_tokens}, ${u.output_tokens}, ${u.cache_read_input_tokens ?? 0}, ${u.cache_creation_input_tokens ?? 0}, ${c}, ${ref ?? null})`;
  return c;
}

export async function totalSpend(): Promise<number> {
  const r = await sql`SELECT COALESCE(SUM(cost_usd),0)::float AS s FROM api_spend`;
  return Number(r[0].s);
}

export function normHash(text: string): string {
  const n = text
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\b(the|a|an|which|what|who|of|in|is|was|did|does)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return createHash("sha1").update(n).digest("hex");
}

export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const CATEGORIES: { name: string; subtopics: string[] }[] = [
  { name: "UAE and Gulf", subtopics: ["UAE founding and rulers", "Emirates and cities", "landmarks and architecture", "Emirati culture and traditions", "Gulf countries (Saudi, Oman, Qatar, Bahrain, Kuwait)", "UAE economy, airlines and ports", "desert, sea and wildlife of Arabia", "UAE space programme and records", "Gulf history and pearling", "Arabic words and everyday life in the UAE"] },
  { name: "Cars", subtopics: ["car brands and logos", "famous models and nicknames", "Formula 1 and motorsport", "car technology and engineering", "car history and inventors", "supercars and hypercars", "SUVs and off-roading (desert driving)", "road rules and signs", "car manufacturing countries", "electric vehicles"] },
  { name: "Movies and TV", subtopics: ["Hollywood blockbusters", "animated films", "TV sitcoms and dramas", "film directors", "famous movie quotes (paraphrased)", "superhero films", "Oscars and awards", "streaming-era series", "film soundtracks and composers", "classic cinema"] },
  { name: "Cricket and Sport", subtopics: ["cricket World Cups", "cricket rules and terms", "IPL and T20 leagues", "cricket legends (India, Pakistan, Sri Lanka, Bangladesh, Australia, England)", "football (soccer) clubs and World Cups", "Olympics", "tennis grand slams", "UAE sporting events (F1 Abu Dhabi, Dubai tennis, UFC, horse racing)", "athletics and records (historic)", "other sports: golf, boxing, basketball"] },
  { name: "Science", subtopics: ["human body", "chemistry and elements", "physics and forces", "space and astronomy", "animals and biology", "earth science and weather", "famous scientists and discoveries", "plants", "units and measurements", "everyday science"] },
  { name: "History", subtopics: ["ancient civilisations", "Islamic golden age", "medieval world", "empires and dynasties", "world wars", "explorers and voyages", "inventions through history", "independence movements (incl. India and Pakistan)", "famous leaders of the past", "20th century events"] },
  { name: "Geography", subtopics: ["capital cities", "flags", "rivers and lakes", "mountains and deserts", "countries and borders", "islands and oceans", "world cities and landmarks", "currencies", "population and size facts", "climate zones"] },
  { name: "Food", subtopics: ["Emirati and Arabic cuisine", "Indian and Pakistani dishes", "Filipino and Asian dishes", "spices and herbs", "fruits and vegetables", "desserts and sweets", "world dishes and origins", "cooking terms and techniques", "drinks (coffee, tea, juices - no alcohol)", "food science and nutrition"] },
  { name: "Tech", subtopics: ["internet and the web", "smartphones and apps", "computer history", "tech companies and founders", "programming basics", "video games and consoles", "social media", "gadgets and inventions", "AI and robotics (stable facts only)", "computer hardware"] },
  { name: "General Knowledge", subtopics: ["language and words", "famous people", "art and artists", "books and authors", "world records (stable)", "money and economics", "festivals and holidays around the world", "brands and logos", "mythology and legends", "numbers and trivia"] },
  { name: "Bollywood", subtopics: ["classic Bollywood films", "modern Bollywood blockbusters", "Bollywood actors (Khans, Bachchans, Kapoors)", "Bollywood actresses", "Bollywood songs and playback singers", "directors and producers", "famous dialogues (paraphrased)", "Filmfare and awards", "film remakes and box office records (historic)", "regional cinema crossovers (Tollywood, Kollywood)"] },
  { name: "Music", subtopics: ["pop music hits", "Arabic music stars", "Bollywood and Indian music", "rock legends", "musical instruments", "music theory basics", "K-pop and global pop", "classical composers", "hip-hop and R&B", "music awards and festivals"] },
];

export const DIFFICULTY_GUIDE = `Difficulty scale (matches the 15 steps of the prize ladder):
1  = Trivially easy, almost every adult knows it (95%+). Often playful, with one or two silly wrong options.
2  = Very easy (90%+).
3  = Easy, most people know it (80%+).
4  = Easy-medium (70%+).
5  = Medium-easy: common knowledge but needs a moment's thought (60%+).
6  = Medium (50%).
7  = Medium: a regular quiz player knows it (40%).
8  = Medium-hard (30-35%).
9  = Hard for casual players; enthusiasts of the topic know it (25%).
10 = Hard (20%).
11 = Very hard: strong quiz players (15%).
12 = Very hard (10-12%).
13 = Expert level (7-10%).
14 = Expert level, obscure but fully verifiable (5%).
15 = The million-dirham question: very obscure yet with ONE indisputable, verifiable answer (<5%).
Percentages = share of a typical adult audience in the UAE who would answer correctly without help.
Calibration anchors (style only, never reuse them):
- Level 1: "How many legs does a spider have?"
- Level 4: "Which planet is closest to the Sun?"
- Level 7: "Which country gifted the Statue of Liberty to the USA?"
- Level 10: "Which element has the chemical symbol W?" (Tungsten)
- Level 12: "Which Indian city hosted the first-ever Test match played in India, in 1933?" (Bombay)
- Level 14: "What was the name of the first ship to transit the Suez Canal's official 1869 opening procession?" (L'Aigle)
- Level 15: "In which year was the Dubai World Cup horse race first run?" (1996)
Most quiz writers make high levels too easy. Facts that a well-read person living in the region would already know are level 3-7, not 9+. For levels 11-15, test specific details (exact years, second-tier names, origins, firsts, technical terms) that only true enthusiasts or experts would know, while keeping one indisputable answer.`;
