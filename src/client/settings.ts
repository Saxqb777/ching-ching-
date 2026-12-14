"use client";
import { useSyncExternalStore } from "react";

export type Quality = "auto" | "high" | "medium" | "low" | "lite";
export type Settings = { sound: boolean; music: boolean; voice: boolean; quality: Quality };

const KEY = "cc_settings_v1";
const DEFAULTS: Settings = { sound: true, music: true, voice: true, quality: "auto" };
let state: Settings = DEFAULTS;
let loaded = false;
const subs = new Set<() => void>();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) state = { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {}
}

export function getSettings(): Settings {
  load();
  return state;
}

export function setSettings(p: Partial<Settings>) {
  load();
  state = { ...state, ...p };
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {}
  subs.forEach((f) => f());
}

export function useSettings(): Settings {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    getSettings,
    () => DEFAULTS
  );
}

/** Pick a starting graphics tier for this device. */
export function detectTier(): "high" | "medium" | "low" | "lite" {
  if (typeof window === "undefined") return "medium";
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2") || c.getContext("webgl");
    if (!gl) return "lite";
  } catch {
    return "lite";
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const cores = nav.hardwareConcurrency ?? 4;
  const mem = nav.deviceMemory ?? 4;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  if (cores <= 2 || mem <= 2) return "low";
  if (coarse || window.innerWidth < 820) return cores >= 6 ? "medium" : "low";
  return cores >= 6 ? "high" : "medium";
}
