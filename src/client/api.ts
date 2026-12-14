import type { GameView, Lifeline, PublicQuestion } from "@/lib/ladder";

export type AnswerResult = {
  correct: boolean;
  retry?: boolean;
  correctIndex?: number;
  explanation?: string;
  status: GameView["status"];
  level: number;
  prize: number;
  safeHaven?: boolean;
  timedOut?: boolean;
  dragMs: number;
};

export class ApiError extends Error {
  status: number;
  constructor(msg: string, status: number) {
    super(msg);
    this.status = status;
  }
}

async function call<T>(url: string, body?: unknown): Promise<T> {
  const r = await fetch(url, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(j.error || "Something went wrong. Try again.", r.status);
  return j as T;
}

export const api = {
  start: (mode: "classic" | "daily", previousGameId?: string) => call<{ game: GameView; lastFall?: number | null; playerName?: string | null; resumed?: boolean }>("/api/game/start", { mode, previousGameId }),
  next: (gameId: string) => call<{ game: GameView }>("/api/game/next", { gameId }),
  answer: (gameId: string, choice: number, b: { timeMs: number; switches: number; hovers: Record<string, number>; timeout?: boolean }) => call<{ result: AnswerResult; game: GameView }>("/api/game/answer", { gameId, choice, ...b }),
  lifeline: (gameId: string, type: Lifeline, friendId?: string) => call<{ payload: { removed?: number[]; poll?: number[]; friendId?: string; question?: PublicQuestion }; game: GameView }>("/api/game/lifeline", { gameId, type, friendId }),
  walk: (gameId: string) => call<{ result: { prize: number; correctIndex?: number; explanation?: string }; game: GameView }>("/api/game/walk", { gameId }),
  state: (id: string) => call<{ game: GameView }>(`/api/game/state?id=${encodeURIComponent(id)}`),
  me: () => call<{ player: { name: string; code: string } | null; memory?: { best_prize_aed: number; skill_rating: number } | null; friends?: { name: string; code: string; best: number }[]; games?: number }>("/api/me"),
  signup: (b: { name: string; contact: string; pin: string; invite?: string }) => call<{ player: { name: string; code: string } }>("/api/auth/signup", b),
  login: (b: { contact: string; pin: string }) => call<{ player: { name: string; code: string } }>("/api/auth/login", b),
  logout: () => call<{ ok: boolean }>("/api/auth/logout", {}),
  addFriend: (code: string) => call<{ friend: { name: string } }>("/api/friends", { code }),
  board: (scope: "global" | "friends" | "daily") => call<{ rows: { name: string; prize: number; me?: boolean; level?: number; status?: string }[]; needsAccount?: boolean }>(`/api/leaderboard?scope=${scope}`),
  daily: () => call<{ day: string; attempt: { id: string; status: string; prize_aed: number; level: number } | null }>("/api/daily"),
  party: (names: string[]) => call<{ partyId: string; games: GameView[] }>("/api/party", { names }),
  share: (gameId: string) => call<{ ok: boolean }>("/api/share", { gameId }).catch(() => null),
  customAvailable: () => call<{ available: boolean }>("/api/custom"),
};

/** Stream plain text from a POST route. Resolves with the full text and response headers. */
export async function streamPost(url: string, body: unknown, onText: (full: string) => void, signal?: AbortSignal): Promise<{ text: string; headers: Headers; ok: boolean; status: number }> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  if (!r.ok || !r.body) {
    const j = await r.json().catch(() => ({}));
    return { text: j.error ?? "", headers: r.headers, ok: false, status: r.status };
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    text += dec.decode(value, { stream: true });
    onText(text);
  }
  return { text: text.trim(), headers: r.headers, ok: true, status: r.status };
}

/** Like streamPost, but resolves as soon as headers arrive, with a promise for the full text. */
export async function openStream(url: string, body: unknown, onText: (full: string) => void): Promise<{ headers: Headers; done: Promise<string> }> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok || !r.body) return { headers: r.headers, done: Promise.resolve("") };
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  const done = (async () => {
    let text = "";
    for (;;) {
      const { done: d, value } = await reader.read();
      if (d) break;
      text += dec.decode(value, { stream: true });
      onText(text);
    }
    return text.trim();
  })();
  return { headers: r.headers, done };
}
