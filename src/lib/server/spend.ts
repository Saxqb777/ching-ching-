import "server-only";
import { q } from "./db";

// USD per million tokens (standard API pricing).
const PRICES: Record<string, { in: number; out: number; cacheRead: number }> = {
  "claude-opus-5-5": { in: 4, out: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { in: 2, out: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { in: 0.1, out: 0.5, cacheRead: 0.01 },
};

export type Usage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

export function cost(model: string, u: Usage): number {
  const p = PRICES[model] ?? PRICES["claude-opus-5-5"];
  return (
    (u.input_tokens * p.in +
      (u.cache_creation_input_tokens ?? 0) * p.in * 1.25 +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      u.output_tokens * p.out) /
    1e6
  );
}

export async function logSpend(purpose: string, model: string, u: Usage, ref?: string, playerId?: string | null) {
  const c = cost(model, u);
  try {
    await q`INSERT INTO api_spend (purpose, model, is_batch, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, ref, player_id)
            VALUES (${purpose}, ${model}, false, ${u.input_tokens}, ${u.output_tokens}, ${u.cache_read_input_tokens ?? 0}, ${u.cache_creation_input_tokens ?? 0}, ${c}, ${ref ?? null}, ${playerId ?? null})`;
  } catch {}
  return c;
}

let cache: { at: number; ok: boolean } | null = null;

/** Live gameplay calls. The daily cap counts only these; one-off question-bank builds count toward the total cap only. */
const LIVE_PURPOSES = ["host", "friend", "expert", "custom_topic", "custom_check", "tts"];

/** True while live AI is allowed: under the daily cap and the all-time cap. Cached 20s. */
export async function aiBudgetOk(): Promise<boolean> {
  if (!process.env.ANTHROPIC_API_KEY) return false;
  if (cache && Date.now() - cache.at < 20_000) return cache.ok;
  const daily = Number(process.env.DAILY_CAP_USD ?? 3);
  const total = Number(process.env.TOTAL_CAP_USD ?? 50);
  const r = await q<{ today: number; all: number }>`
    SELECT COALESCE(SUM(cost_usd) FILTER (WHERE ts >= date_trunc('day', now() AT TIME ZONE 'UTC') AND purpose = ANY(${LIVE_PURPOSES})),0)::float AS today,
           COALESCE(SUM(cost_usd),0)::float AS all
    FROM api_spend`;
  const ok = r[0].today < daily && r[0].all < total;
  cache = { at: Date.now(), ok };
  return ok;
}

/** Fixed-window counter. Returns true if under the limit (and counts this hit). */
export async function rateLimit(key: string, limit: number, windowSec: number): Promise<boolean> {
  const bucket = `${key}:${Math.floor(Date.now() / 1000 / windowSec)}`;
  const r = await q<{ count: number }>`
    INSERT INTO rate_limits (bucket, count) VALUES (${bucket}, 1)
    ON CONFLICT (bucket) DO UPDATE SET count = rate_limits.count + 1, updated_at = now()
    RETURNING count`;
  return r[0].count <= limit;
}

/** Adds n to a daily counter and returns the new total. */
export async function addDaily(key: string, n: number): Promise<number> {
  const bucket = `${key}:${new Date().toISOString().slice(0, 10)}`;
  const r = await q<{ count: number }>`
    INSERT INTO rate_limits (bucket, count) VALUES (${bucket}, ${n})
    ON CONFLICT (bucket) DO UPDATE SET count = rate_limits.count + ${n}, updated_at = now()
    RETURNING count`;
  return r[0].count;
}
