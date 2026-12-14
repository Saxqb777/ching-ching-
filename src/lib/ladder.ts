// Shared (client + server) game constants.

export const LADDER: number[] = [
  500, 1_000, 2_000, 3_000, 5_000, // 5 = first safe haven
  7_500, 10_000, 15_000, 25_000, 50_000, // 10 = second safe haven
  75_000, 125_000, 250_000, 500_000, 1_000_000,
];

export const SAFE_LEVELS = [5, 10];

export const LIFELINES = ["fifty", "audience", "phone", "swap", "double", "freeze", "expert"] as const;
export type Lifeline = (typeof LIFELINES)[number];

export const LIFELINE_INFO: Record<Lifeline, { name: string; short: string; blurb: string }> = {
  fifty: { name: "50:50", short: "50:50", blurb: "Two wrong answers disappear." },
  audience: { name: "Ask the Audience", short: "Audience", blurb: "The studio votes. Less reliable as the stakes rise." },
  phone: { name: "Phone a Friend", short: "Phone", blurb: "Thirty seconds on the line with someone who thinks they know." },
  swap: { name: "Swap Question", short: "Swap", blurb: "Bin this question, get a fresh one at the same level." },
  double: { name: "Double Dip", short: "Double", blurb: "Two guesses on this question. One wrong guess is forgiven." },
  freeze: { name: "Freeze Timer", short: "Freeze", blurb: "Stop the clock on this question." },
  expert: { name: "Ask the Expert", short: "Expert", blurb: "Reasoned answer with an honest confidence score." },
};

/** Seconds allowed per level. null = untimed. */
export function timeLimit(level: number): number | null {
  if (level <= 5) return 30;
  if (level <= 10) return 45;
  return null;
}

export const TIME_GRACE_MS = 2500;

/** Seconds added to the clock while a lifeline plays out. */
export const LIFELINE_BONUS_S: Partial<Record<Lifeline, number>> = { phone: 40, expert: 20, audience: 8, fifty: 3, double: 2 };

export function prizeFor(level: number): number {
  return level <= 0 ? 0 : LADDER[level - 1];
}

/** Guaranteed amount if you get the question at `level` wrong. */
export function safetyNet(level: number): number {
  const passed = level - 1;
  const safe = [...SAFE_LEVELS].reverse().find((s) => s <= passed);
  return safe ? LADDER[safe - 1] : 0;
}

export function fmtAED(n: number): string {
  return "AED " + n.toLocaleString("en-US");
}

export function fmtShort(n: number): string {
  if (n >= 1_000_000) return n / 1_000_000 + "M";
  if (n >= 1_000) return n / 1_000 + "K";
  return String(n);
}

export const CATEGORY_LIST = [
  "UAE and Gulf", "Cars", "Movies and TV", "Cricket and Sport", "Science", "History",
  "Geography", "Food", "Tech", "General Knowledge", "Bollywood", "Music",
];

export type PublicQuestion = {
  id: number;
  level: number;
  text: string;
  options: string[];
  category: string;
  removed: number[]; // indices hidden by 50:50
  timeLimit: number | null;
  frozen: boolean;
  doubleDip: "off" | "armed" | "used";
  wrongGuess: number | null; // double dip first miss
  elapsedMs: number; // server-side clock for this question (lifelines push it back)
};

export type GameView = {
  id: string;
  mode: string;
  status: "active" | "won" | "lost" | "walked" | "timeout";
  level: number;
  prize: number; // banked (last correct level)
  lifelines: Record<Lifeline, boolean>; // true = used
  question: PublicQuestion | null;
  playerName?: string;
  topic?: string;
};
