import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { aiBudgetOk, logSpend } from "./spend";

export const MODELS = {
  host: "claude-haiku-5-5", // fast: live host lines + friend chats
  expert: "claude-sonnet-5-5",
  strong: "claude-opus-5-5", // custom-topic generation + fact checks
} as const;

let _client: Anthropic | null = null;
export function claude() {
  if (!_client) _client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, baseURL: "https://api.anthropic.com", maxRetries: 1 });
  return _client;
}

export async function aiAvailable() {
  try {
    return await aiBudgetOk();
  } catch {
    return false;
  }
}

/** Fast no-thinking params for the given model. */
export function fastParams(model: string) {
  if (model === MODELS.host) return { thinking: { type: "disabled" }, output_config: { effort: "low" } };
  if (model === MODELS.expert) return { thinking: { type: "between_tools" }, output_config: { effort: "low" } };
  return { thinking: { type: "adaptive" }, output_config: { effort: "low" } };
}

/**
 * Streams plain text from Claude as a web ReadableStream. Logs spend at the end.
 * If AI is unavailable or the call fails, streams `fallback` instead.
 */
export function streamText(opts: {
  model: string;
  system: string;
  messages: Anthropic.MessageParam[];
  maxTokens: number;
  purpose: string;
  ref?: string;
  playerId?: string | null;
  fallback: () => string;
  onDone?: (full: string) => void | Promise<void>;
}): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    async start(ctl) {
      let full = "";
      const finish = async () => {
        try {
          await opts.onDone?.(full);
        } catch {}
        ctl.close();
      };
      if (!(await aiAvailable())) {
        full = opts.fallback();
        ctl.enqueue(enc.encode(full));
        return finish();
      }
      try {
        const stream = claude().messages.stream({
          model: opts.model,
          max_tokens: opts.maxTokens,
          system: opts.system,
          messages: opts.messages,
          ...(fastParams(opts.model) as any),
        });
        for await (const ev of stream) {
          if (ev.type === "content_block_delta" && ev.delta.type === "text_delta") {
            full += ev.delta.text;
            ctl.enqueue(enc.encode(ev.delta.text));
          }
        }
        const msg = await stream.finalMessage();
        await logSpend(opts.purpose, opts.model, msg.usage as any, opts.ref, opts.playerId);
        if (!full.trim()) {
          full = opts.fallback();
          ctl.enqueue(enc.encode(full));
        }
      } catch (e) {
        if (!full) {
          full = opts.fallback();
          ctl.enqueue(enc.encode(full));
        }
      }
      return finish();
    },
  });
}

/** One-shot JSON call with structured output. Returns null on failure. */
export async function jsonCall<T>(opts: {
  model: string;
  system: string;
  user: string;
  schema: object;
  maxTokens: number;
  purpose: string;
  ref?: string;
  playerId?: string | null;
  effort?: "low" | "medium" | "high";
}): Promise<T | null> {
  try {
    const base = fastParams(opts.model) as any;
    const res = await claude().messages.create({
      model: opts.model,
      max_tokens: opts.maxTokens,
      system: opts.system,
      messages: [{ role: "user", content: opts.user }],
      ...base,
      output_config: { ...base.output_config, ...(opts.effort ? { effort: opts.effort } : {}), format: { type: "json_schema", schema: opts.schema } },
    } as any);
    await logSpend(opts.purpose, opts.model, res.usage as any, opts.ref, opts.playerId);
    const text = (res.content as any[]).filter((b) => b.type === "text").map((b) => b.text).join("");
    return JSON.parse(text) as T;
  } catch (e) {
    console.error("jsonCall failed", opts.purpose, (e as Error).message);
    return null;
  }
}
