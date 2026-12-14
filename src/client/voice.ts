// Speech: ElevenLabs through /api/tts when configured, otherwise the browser voice.
// Reports a 0..1 mouth amplitude while speaking.
import { sound } from "./audio";

type SpeakOpts = { voice: string; rate?: number; pitch?: number; onAmp?: (a: number) => void };

let ttsDownUntil = 0;
let current: { stop: () => void } | null = null;
let voiceOn = true;
let cachedVoices: SpeechSynthesisVoice[] = [];

export function setVoiceOn(on: boolean) {
  voiceOn = on;
  if (!on) stopSpeaking();
}
export function isVoiceOn() {
  return voiceOn;
}

export function primeSpeech() {
  try {
    if (typeof speechSynthesis === "undefined") return;
    cachedVoices = speechSynthesis.getVoices();
    speechSynthesis.onvoiceschanged = () => (cachedVoices = speechSynthesis.getVoices());
    const u = new SpeechSynthesisUtterance(" ");
    u.volume = 0;
    speechSynthesis.speak(u);
  } catch {}
}

export function stopSpeaking() {
  current?.stop();
  current = null;
  try {
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  } catch {}
}

function pickVoice(id: string): SpeechSynthesisVoice | null {
  const vs = cachedVoices.length ? cachedVoices : typeof speechSynthesis !== "undefined" ? speechSynthesis.getVoices() : [];
  if (!vs.length) return null;
  const en = vs.filter((v) => v.lang.toLowerCase().startsWith("en"));
  const find = (...names: string[]) => en.find((v) => names.some((n) => v.name.toLowerCase().includes(n)));
  const byLang = (l: string) => en.find((v) => v.lang.toLowerCase().replace("_", "-").startsWith(l));
  switch (id) {
    case "host":
      return find("daniel", "uk english male", "arthur", "oliver", "george", "ryan") ?? byLang("en-gb") ?? en[0] ?? null;
    case "farooq":
    case "imran":
      return find("rishi", "prabhat", "ravi") ?? byLang("en-in") ?? find("daniel", "fred") ?? en[0] ?? null;
    case "mariam":
    case "priya":
      return find("veena", "heera", "neerja", "isha") ?? byLang("en-in") ?? find("samantha", "karen", "moira", "female") ?? en[0] ?? null;
    case "expert":
      return find("serena", "kate", "karen", "samantha", "uk english female") ?? byLang("en-gb") ?? en[0] ?? null;
    case "leo":
      return find("aaron", "alex", "tom", "guy") ?? byLang("en-au") ?? en[0] ?? null;
    default:
      return find("alex", "fred", "us english") ?? byLang("en-us") ?? en[0] ?? null;
  }
}

/** Speak a line. Resolves when finished (or interrupted). */
export function speak(text: string, o: SpeakOpts): Promise<void> {
  stopSpeaking();
  const clean = text.replace(/[*_#>`]/g, "").trim();
  if (!voiceOn || !clean || sound.muted) return new Promise((res) => setTimeout(res, Math.min(4500, 600 + clean.length * 38)));
  return new Promise<void>((resolve) => {
    let stopped = false;
    let raf = 0;
    const finish = () => {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(raf);
      o.onAmp?.(0);
      sound.duckMusic(false);
      resolve();
    };
    const handle = { stop: finish };
    current = handle;
    sound.duckMusic(true);

    const browser = () => {
      if (stopped) return;
      if (typeof speechSynthesis === "undefined") return setTimeout(finish, 600 + clean.length * 40);
      const u = new SpeechSynthesisUtterance(clean);
      const v = pickVoice(o.voice);
      if (v) u.voice = v;
      u.rate = o.rate ?? 1;
      u.pitch = o.pitch ?? 1;
      u.volume = 1;
      let pulse = 0;
      u.onboundary = () => (pulse = 1);
      u.onend = finish;
      u.onerror = finish;
      const tick = () => {
        pulse *= 0.86;
        o.onAmp?.(Math.min(1, 0.25 + pulse * 0.6 + Math.random() * 0.25));
        raf = requestAnimationFrame(tick);
      };
      tick();
      handle.stop = () => {
        try {
          speechSynthesis.cancel();
        } catch {}
        finish();
      };
      speechSynthesis.speak(u);
      // safety: some engines never fire onend
      setTimeout(finish, 2500 + clean.length * 110);
    };

    if (Date.now() < ttsDownUntil || !sound.ctx) return browser();
    const ac = new AbortController();
    handle.stop = () => {
      ac.abort();
      finish();
    };
    fetch("/api/tts", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: clean, voice: o.voice }), signal: ac.signal })
      .then(async (r) => {
        if (r.status !== 200) {
          ttsDownUntil = Date.now() + 5 * 60_000;
          return browser();
        }
        const blob = await r.blob();
        if (stopped) return;
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        const ctx = sound.ctx!;
        const src = ctx.createMediaElementSource(audio);
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        src.connect(an).connect(sound.voice);
        const buf = new Uint8Array(an.fftSize);
        const tick = () => {
          an.getByteTimeDomainData(buf);
          let s = 0;
          for (let i = 0; i < buf.length; i++) {
            const x = (buf[i] - 128) / 128;
            s += x * x;
          }
          o.onAmp?.(Math.min(1, Math.sqrt(s / buf.length) * 5));
          raf = requestAnimationFrame(tick);
        };
        audio.onended = () => {
          URL.revokeObjectURL(url);
          finish();
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          browser();
        };
        handle.stop = () => {
          audio.pause();
          URL.revokeObjectURL(url);
          finish();
        };
        await audio.play().catch(() => browser());
        tick();
      })
      .catch(() => {
        if (!stopped) browser();
      });
  });
}
