"use client";
import { useEffect, useRef, useState } from "react";
import { LADDER, SAFE_LEVELS, LIFELINES, LIFELINE_INFO, fmtShort, type Lifeline } from "@/lib/ladder";
import { sound } from "@/client/audio";
import { useStage } from "./Stage";

// ---------------------------------------------------------------- glyphs
export function Glyph({ name }: { name: Lifeline | "vault" | "sound" | "mute" | "gear" | "close" | "ladder" }) {
  const p = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  switch (name) {
    case "fifty": // a bar split in two
      return (
        <svg viewBox="0 0 32 32" {...p}>
          <path d="M5 21 L8 13 H14.5 L13 21 Z" />
          <path d="M18 21 L19.5 13 H24 L27 21 Z" />
          <path d="M16 9 V25" strokeDasharray="2 2.5" />
        </svg>
      );
    case "audience": // a row of heads over poll bars
      return (
        <svg viewBox="0 0 32 32" {...p}>
          <circle cx="9" cy="9" r="2.4" />
          <circle cx="16" cy="8" r="2.4" />
          <circle cx="23" cy="9" r="2.4" />
          <path d="M7 26 V19 M12.5 26 V15 M19 26 V21 M24.5 26 V17" />
        </svg>
      );
    case "phone": // old handset
      return (
        <svg viewBox="0 0 32 32" {...p}>
          <path d="M8 12 C8 9 10 7.5 12 7.5 L13 7.5 L14.5 11.5 L12.5 13 C13.5 16 16 18.5 19 19.5 L20.5 17.5 L24.5 19 L24.5 20 C24.5 22 23 24 20 24 C13 24 8 19 8 12 Z" />
        </svg>
      );
    case "swap": // two arrows around an ingot
      return (
        <svg viewBox="0 0 32 32" {...p}>
          <path d="M11 13.5 L12.5 10 H19.5 L21 13.5 Z" />
          <path d="M6 18 A10 10 0 0 0 24 21 M24 21 L24.5 17 M24 21 L20.5 20" />
          <path d="M26 14 A10 10 0 0 0 8 11 M8 11 L7.5 15 M8 11 L11.5 12" />
        </svg>
      );
    case "double": // two strikes, one forgiven
      return (
        <svg viewBox="0 0 32 32" {...p}>
          <circle cx="12" cy="16" r="6" />
          <circle cx="20" cy="16" r="6" />
          <path d="M9.5 13.5 L14.5 18.5 M14.5 13.5 L9.5 18.5" />
        </svg>
      );
    case "freeze": // hourglass, stopped
      return (
        <svg viewBox="0 0 32 32" {...p}>
          <path d="M10 6 H22 M10 26 H22 M11 6 C11 12 21 12 21 16 C21 20 11 20 11 26 M21 6 C21 12 11 12 11 16 C11 20 21 20 21 26" />
          <path d="M6 16 H26" />
        </svg>
      );
    case "expert": // assayer's loupe
      return (
        <svg viewBox="0 0 32 32" {...p}>
          <circle cx="13.5" cy="13.5" r="7" />
          <path d="M18.5 18.5 L25.5 25.5" strokeWidth="2.6" />
          <path d="M11 11 L13.5 9.5 L16 11 L13.5 17.5 Z" />
        </svg>
      );
    case "vault":
      return (
        <svg viewBox="0 0 32 32" {...p}>
          <rect x="6" y="6" width="20" height="20" />
          <circle cx="16" cy="16" r="5" />
          <path d="M16 11 V13 M16 19 V21 M11 16 H13 M19 16 H21" />
        </svg>
      );
    case "sound":
      return (
        <svg viewBox="0 0 32 32" {...p}>
          <path d="M7 13 H11 L17 8 V24 L11 19 H7 Z" />
          <path d="M21 12 C23 14 23 18 21 20 M24 9 C28 13 28 19 24 23" />
        </svg>
      );
    case "mute":
      return (
        <svg viewBox="0 0 32 32" {...p}>
          <path d="M7 13 H11 L17 8 V24 L11 19 H7 Z" />
          <path d="M21 13 L27 19 M27 13 L21 19" />
        </svg>
      );
    case "gear":
      return (
        <svg viewBox="0 0 32 32" {...p}>
          <circle cx="16" cy="16" r="4" />
          <path d="M16 5 V9 M16 23 V27 M5 16 H9 M23 16 H27 M8.2 8.2 L11 11 M21 21 L23.8 23.8 M8.2 23.8 L11 21 M21 11 L23.8 8.2" />
        </svg>
      );
    case "close":
      return (
        <svg viewBox="0 0 32 32" {...p}>
          <path d="M9 9 L23 23 M23 9 L9 23" />
        </svg>
      );
    case "ladder":
      return (
        <svg viewBox="0 0 32 32" {...p}>
          <path d="M9 25 H23 M10 20 H22 M11 15 H21 M12 10 H20" />
        </svg>
      );
  }
}

// ---------------------------------------------------------------- ladder
export function Ladder({ level, banked, compact = false, fell }: { level: number; banked: number; compact?: boolean; fell?: number | null }) {
  const rows = [...LADDER.keys()].map((i) => i + 1).reverse();
  return (
    <ol className={`ladder ${compact ? "ladder--compact" : ""}`} aria-label="Prize ladder">
      {rows.map((L) => {
        const state = L === level ? "now" : L <= banked ? "won" : "ahead";
        const safe = SAFE_LEVELS.includes(L);
        return (
          <li key={L} className={`rung rung--${state} ${safe ? "rung--safe" : ""} ${fell === L ? "rung--fell" : ""}`} aria-current={L === level ? "step" : undefined}>
            <span className="rung__n">{L}</span>
            <span className="rung__v">{L === 15 ? "1,000,000" : LADDER[L - 1].toLocaleString("en-US")}</span>
            {safe && (
              <span className="rung__safe" title="Safety net: you keep this even if you fall">
                <Glyph name="vault" />
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

// ---------------------------------------------------------------- lifelines
export function Lifelines({ used, disabled, onUse, armed, untimed }: { used: Record<Lifeline, boolean>; disabled: boolean; onUse: (l: Lifeline) => void; armed: boolean; untimed: boolean }) {
  return (
    <div className="lifelines" role="toolbar" aria-label="Lifelines">
      {LIFELINES.map((l) => {
        const off = used[l] || disabled || (l === "freeze" && untimed);
        return (
          <button
            key={l}
            className={`token ${used[l] ? "token--spent" : ""} ${l === "double" && armed ? "token--armed" : ""}`}
            disabled={off}
            onClick={() => onUse(l)}
            onPointerEnter={() => !off && sound.hover()}
            aria-label={`${LIFELINE_INFO[l].name}${used[l] ? " (used)" : ""}: ${LIFELINE_INFO[l].blurb}`}
            title={l === "freeze" && untimed ? "No clock on this question" : LIFELINE_INFO[l].blurb}
          >
            <span className="token__face">
              <Glyph name={l} />
            </span>
            <span className="token__label">{LIFELINE_INFO[l].short}</span>
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- fuse timer
/** A burning fuse along the top of the question plate. */
export function Fuse({ deadline, limit, frozen, onTimeout, paused }: { deadline: number | null; limit: number | null; frozen: boolean; onTimeout: () => void; paused: boolean }) {
  const bar = useRef<HTMLDivElement>(null);
  const num = useRef<HTMLSpanElement>(null);
  const fired = useRef(false);
  const lastSec = useRef(-1);
  const cb = useRef(onTimeout);
  cb.current = onTimeout;
  useEffect(() => {
    fired.current = false;
    if (!deadline || !limit || frozen) return;
    let raf = 0;
    const total = Math.max(limit * 1000, deadline - Date.now());
    const tick = () => {
      const left = Math.max(0, deadline - Date.now());
      const f = Math.min(1, left / total);
      if (bar.current) {
        bar.current.style.setProperty("--f", f.toFixed(4));
        bar.current.classList.toggle("fuse--hot", left < 10_000);
      }
      const s = Math.ceil(left / 1000);
      if (num.current) num.current.textContent = String(s);
      if (s !== lastSec.current && s <= 10 && s > 0 && !paused) sound.tick(s <= 5);
      lastSec.current = s;
      if (left <= 0 && !fired.current) {
        fired.current = true;
        cb.current();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [deadline, limit, frozen, paused]);
  if (!limit) return <div className="fuse fuse--none" aria-hidden="true" />;
  return (
    <div className={`fuse ${frozen ? "fuse--frozen" : ""}`} ref={bar} style={{ ["--f" as string]: deadline ? 1 : 1 }} role="timer" aria-label="Time left">
      <div className="fuse__cord" />
      <div className="fuse__tip" />
      <span className="fuse__n" ref={num}>
        {frozen ? "" : limit}
      </span>
      {frozen && <span className="fuse__frozen">Clock stopped</span>}
    </div>
  );
}

// ---------------------------------------------------------------- nerve meter
/** A gold ECG trace that speeds up and spikes with the player's nerves. */
export function Nerve({ value }: { value: number }) {
  const path = useRef<SVGPathElement>(null);
  const v = useRef(value);
  v.current = value;
  useEffect(() => {
    let raf = 0;
    let phase = 0;
    let last = performance.now();
    const W = 120, H = 28, N = 60;
    const pts: number[] = Array(N).fill(H / 2);
    const loop = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const n = v.current;
      phase += dt * (1 + n * 2.4);
      const beat = phase % 1;
      let y = H / 2 + (Math.random() - 0.5) * (1 + n * 2.5);
      if (beat < 0.05) y = H / 2 - (4 + n * 9);
      else if (beat < 0.1) y = H / 2 + (3 + n * 6);
      pts.shift();
      pts.push(y);
      if (path.current) path.current.setAttribute("d", pts.map((p, i) => `${i ? "L" : "M"}${((i / (N - 1)) * W).toFixed(1)} ${p.toFixed(1)}`).join(" "));
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <div className="nerve" title="Your nerve, as DAHAB reads it">
      <svg viewBox="0 0 120 28" preserveAspectRatio="none">
        <path ref={path} fill="none" stroke="currentColor" strokeWidth="1.3" />
      </svg>
      <span className="nerve__label">Nerve {Math.round(value * 100)}</span>
    </div>
  );
}

// ---------------------------------------------------------------- host slot
/** Where DAHAB appears: the 3D bust is projected into this box; lite mode draws an SVG bust. */
export function HostSlot({ mood, className = "" }: { mood: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const stage = useStage();
  useEffect(() => {
    const v = stage.vault();
    const el = ref.current;
    if (!el) return;
    const place = () => {
      const r = el.getBoundingClientRect();
      stage.vault()?.setHostSlot({ x: r.left, y: r.top, w: r.width, h: r.height });
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    if (stage.lite) stage.registerLiteHost(el);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
      v?.setHostSlot(null);
      stage.vault()?.setHostSlot(null);
      stage.registerLiteHost(null);
    };
  }, [stage, stage.ready, stage.lite]);
  return (
    <div className={`host-slot ${className} mood-${mood}`} ref={ref} aria-hidden="true">
      {stage.lite && <LiteHost />}
    </div>
  );
}

function LiteHost() {
  return (
    <svg className="lite-host" viewBox="0 0 120 140">
      <defs>
        <linearGradient id="lh-gold" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#ffe3a0" />
          <stop offset="0.5" stopColor="#d9a93e" />
          <stop offset="1" stopColor="#8a6122" />
        </linearGradient>
      </defs>
      <path d="M20 140 C22 112 40 104 60 104 C80 104 98 112 100 140 Z" fill="#0d1526" />
      <path d="M44 106 L60 122 L76 106" fill="none" stroke="#e9c06a" strokeWidth="2" />
      <path d="M52 112 L60 116 L68 112 L68 120 L60 116 L52 120 Z" fill="#8e1f1a" />
      <polygon points="60,8 84,16 94,40 92,70 80,92 60,100 40,92 28,70 26,40 36,16" fill="url(#lh-gold)" />
      <polygon points="60,8 84,16 72,40 48,40 36,16" fill="#ffe3a0" opacity="0.35" />
      <rect x="38" y="44" width="18" height="7" fill="#07080c" />
      <rect x="64" y="44" width="18" height="7" fill="#07080c" />
      <rect className="lh-eye" x="40" y="46" width="14" height="3" fill="#fff1c8" />
      <rect className="lh-eye" x="66" y="46" width="14" height="3" fill="#fff1c8" />
      <circle cx="73" cy="47.5" r="9" fill="none" stroke="#ffe3a0" strokeWidth="1.6" />
      <rect className="lh-brow lh-brow--l" x="38" y="37" width="18" height="3" fill="#ffe3a0" />
      <rect className="lh-brow lh-brow--r" x="64" y="37" width="18" height="3" fill="#ffe3a0" />
      <g className="lh-mouth">
        <rect className="lh-m1" x="47" y="70" width="26" height="2.4" fill="#ffe3a0" />
        <rect className="lh-m2" x="47" y="75" width="26" height="2.4" fill="#ffe3a0" />
        <rect className="lh-m3" x="47" y="80" width="26" height="2.4" fill="#ffe3a0" />
      </g>
      <path d="M60 22 L63 27 L68 27 L64 31 L66 36 L60 33 L54 36 L56 31 L52 27 L57 27 Z" fill="#fff1c8" opacity="0.9" />
    </svg>
  );
}

// ---------------------------------------------------------------- misc
export function useNow(ms = 1000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export function PrizeTag({ amount, label }: { amount: number; label: string }) {
  return (
    <span className="prize-tag">
      <span className="prize-tag__l">{label}</span>
      <span className="prize-tag__v">AED {amount >= 1_000_000 ? "1,000,000" : amount.toLocaleString("en-US")}</span>
    </span>
  );
}

export const short = fmtShort;
