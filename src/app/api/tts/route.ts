import { body, owner, aiGuard } from "@/lib/server/http";
import { addDaily } from "@/lib/server/spend";

export const maxDuration = 30;

// Original-sounding premade voices; override with env vars.
const VOICES: Record<string, string> = {
  host: process.env.ELEVENLABS_HOST_VOICE || "pNInz6obpgDQGcFmaJgB",
  farooq: "VR6AewLTigWG4xSOukaG",
  zaid: "TxGEqnHWrfWFTfGW9XjX",
  priya: "MF3mGyEYCl7XYWbV9V5O",
  imran: "ErXwobaYiN019PkySvjV",
  mariam: "EXAVITQu4vr4xnSDxMaL",
  leo: "yoZ06aMxZJJ28mfd3POQ",
  expert: "21m00Tcm4TlvDq8ikWAM",
};

/** 204 = no ElevenLabs key / over budget -> client uses the browser voice. */
export async function POST(req: Request) {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) return new Response(null, { status: 204 });
  const b = await body<{ text: string; voice?: string }>(req);
  const text = String(b.text ?? "").replace(/\s+/g, " ").trim().slice(0, 420);
  if (!text) return new Response(null, { status: 204 });
  const o = await owner();
  if (!(await aiGuard("tts", o.deviceId, 40, 500))) return new Response(null, { status: 204 });
  const used = await addDaily("tts-chars", text.length);
  if (used > Number(process.env.ELEVENLABS_DAILY_CHARS ?? 30000)) return new Response(null, { status: 204 });
  const voice = VOICES[b.voice ?? "host"] ?? VOICES.host;
  const isHost = (b.voice ?? "host") === "host";
  const r = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}/stream?output_format=mp3_44100_64`, {
    method: "POST",
    headers: { "xi-api-key": key, "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify({
      text,
      model_id: process.env.ELEVENLABS_MODEL || "eleven_flash_v2_5",
      voice_settings: { stability: isHost ? 0.32 : 0.45, similarity_boost: 0.8, style: isHost ? 0.55 : 0.35, use_speaker_boost: true },
    }),
  });
  if (!r.ok || !r.body) return new Response(null, { status: 204 });
  return new Response(r.body, { headers: { "content-type": "audio/mpeg", "cache-control": "no-store" } });
}
