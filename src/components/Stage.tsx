"use client";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Vault, Tier } from "@/client/vault";
import { Fx } from "@/client/fx";
import { sound } from "@/client/audio";
import { useSettings, detectTier, setSettings } from "@/client/settings";

type StageApi = {
  vault: () => Vault | null;
  fx: () => Fx | null;
  lite: boolean;
  ready: boolean;
  tier: Tier | "lite";
  /** Mouth amplitude for whichever host is showing (3D or lite SVG). */
  hostAmp: (a: number) => void;
  registerLiteHost: (el: HTMLElement | null) => void;
};

const Ctx = createContext<StageApi | null>(null);
export const useStage = () => useContext(Ctx)!;

export function Stage({ children }: { children: ReactNode }) {
  const settings = useSettings();
  const holder = useRef<HTMLDivElement>(null);
  const fxCanvas = useRef<HTMLCanvasElement>(null);
  const vaultRef = useRef<Vault | null>(null);
  const fxRef = useRef<Fx | null>(null);
  const liteHost = useRef<HTMLElement | null>(null);
  const [ready, setReady] = useState(false);
  const [tier, setTier] = useState<Tier | "lite">("medium");
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  const wanted: Tier | "lite" = !mounted ? "medium" : settings.quality === "auto" ? detectTier() : settings.quality;
  const lite = mounted && wanted === "lite";

  useEffect(() => {
    if (!fxCanvas.current) return;
    fxRef.current = new Fx(fxCanvas.current);
    return () => fxRef.current?.dispose();
  }, []);

  useEffect(() => {
    if (!mounted) return;
    if (wanted === "lite") {
      vaultRef.current?.dispose();
      vaultRef.current = null;
      setTier("lite");
      setReady(true);
      return;
    }
    if (vaultRef.current) {
      vaultRef.current.setQuality(wanted, settings.quality === "auto");
      setTier(wanted);
      return;
    }
    let cancelled = false;
    import("@/client/vault")
      .then(({ Vault }) => {
        if (cancelled || !holder.current) return;
        try {
          const v = new Vault(holder.current, { tier: wanted, auto: settings.quality === "auto" });
          v.onTier = (t) => setTier(t);
          v.onBoom = (s) => sound.boom(s);
          vaultRef.current = v;
          setTier(wanted);
        } catch (e) {
          console.error(e);
          setSettings({ quality: "lite" });
        }
        setReady(true);
      })
      .catch(() => setReady(true));
    return () => {
      cancelled = true;
    };
  }, [mounted, wanted, settings.quality]);

  useEffect(
    () => () => {
      vaultRef.current?.dispose();
      vaultRef.current = null;
    },
    []
  );

  const api: StageApi = {
    vault: () => vaultRef.current,
    fx: () => fxRef.current,
    lite,
    ready,
    tier,
    hostAmp: (a) => {
      vaultRef.current?.hostMouth(a);
      liteHost.current?.style.setProperty("--amp", a.toFixed(3));
    },
    registerLiteHost: (el) => (liteHost.current = el),
  };

  return (
    <Ctx.Provider value={api}>
      <div className={`stage ${lite ? "stage--lite" : ""} ${ready ? "is-ready" : ""}`} ref={holder} aria-hidden="true">
        {lite && <LiteBackdrop />}
      </div>
      {children}
      <canvas className="fx" ref={fxCanvas} aria-hidden="true" />
    </Ctx.Provider>
  );
}

/** No-WebGL backdrop: skyline silhouette with lit windows, warm vault glow. */
function LiteBackdrop() {
  const [towers] = useState(() =>
    Array.from({ length: 34 }, (_, i) => {
      const w = 22 + ((i * 37) % 30);
      const h = 80 + ((i * 53) % 220);
      return { x: i * 44 + ((i * 17) % 20), w, h, lit: Array.from({ length: 14 }, (_, k) => ((i * 31 + k * 7) % 5 === 0 ? 1 : 0)) };
    })
  );
  return (
    <svg className="lite-sky" viewBox="0 0 1500 600" preserveAspectRatio="xMidYMax slice">
      {towers.map((t, i) => (
        <g key={i}>
          <rect x={t.x} y={600 - t.h} width={t.w} height={t.h} fill="#0c1220" />
          {t.lit.map((l, k) => (l ? <rect key={k} x={t.x + 5 + (k % 3) * 6} y={600 - t.h + 10 + Math.floor(k / 3) * 14} width="3" height="6" fill="#f2b765" opacity="0.8" /> : null))}
        </g>
      ))}
    </svg>
  );
}
