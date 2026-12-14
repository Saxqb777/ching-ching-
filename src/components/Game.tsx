"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { LADDER, prizeFor, timeLimit, LIFELINE_INFO, LIFELINE_BONUS_S, type GameView, type Lifeline } from "@/lib/ladder";
import { FRIEND_CAST, EXPERT_CAST, HOST_CAST } from "@/lib/cast";
import { api, streamPost, openStream, type AnswerResult } from "@/client/api";
import { sound, haptic } from "@/client/audio";
import { speak, stopSpeaking } from "@/client/voice";
import type { Mood } from "@/client/vault";
import { useStage } from "./Stage";
import { Ladder, Lifelines, Fuse, Nerve, HostSlot, Glyph } from "./parts";

const L = "ABCD";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const intensity = (level: number) => Math.max(0, Math.min(1, (level - 1) / 14));

type Mark = "locked" | "correct" | "wrong" | "dipped" | "reveal";
type Phase = "intro" | "loading" | "asking" | "picked" | "locked" | "revealed" | "over";
type PhoneLine = { who: "you" | "friend"; text: string; live?: boolean };
type Panel =
  | { kind: "friends" }
  | { kind: "phone"; friendId: string; lines: PhoneLine[]; endsAt: number; busy: boolean; ringing: boolean }
  | { kind: "audience"; poll: number[] }
  | { kind: "expert"; text: string; done: boolean; answer?: number; confidence?: number }
  | { kind: "walk" }
  | { kind: "leave" };

export type EndInfo = {
  game: GameView;
  outcome: "won" | "lost" | "walked" | "timeout";
  prize: number;
  reached: number;
  fellAt?: number;
  quote: string;
  ms: number;
  lifelinesUsed: number;
};

type Props = {
  initial: GameView;
  lastFall?: number | null;
  rivals: { name: string; best: number }[];
  partyName?: string;
  onEnd: (e: EndInfo) => void;
  onQuit: () => void;
};

export function Game({ initial, lastFall, rivals, partyName, onEnd, onQuit }: Props) {
  const stage = useStage();
  const V = useCallback(() => stage.vault(), [stage]);
  const id = initial.id;

  const [g, setG] = useState<GameView>(initial);
  const [phase, setPhaseS] = useState<Phase>("loading");
  const [sel, setSelS] = useState<number | null>(null);
  const [marks, setMarks] = useState<Record<number, Mark>>({});
  const [sub, setSub] = useState<{ who: string; text: string; live: boolean }>({ who: "Dahab", text: "", live: false });
  const [panel, setPanelS] = useState<Panel | null>(null);
  const [explain, setExplain] = useState<{ correct: boolean; text: string; walked?: boolean; timedOut?: boolean } | null>(null);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [nerve, setNerve] = useState(0.15);
  const [toast, setToast] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [qKey, setQKey] = useState(0);
  const [mood, setMood] = useState<Mood>("idle");
  const [ladderOpen, setLadderOpen] = useState(false);
  const [lightsOut, setLightsOut] = useState(false);
  const [reached, setReached] = useState(Math.max(0, initial.level - 1));

  const gRef = useRef(g);
  gRef.current = g;
  const phaseRef = useRef(phase);
  const selRef = useRef(sel);
  const panelRef = useRef(panel);
  const nerveRef = useRef(nerve);
  nerveRef.current = nerve;
  const busy = useRef(false);
  const hostTok = useRef(0);
  const lastLine = useRef("");
  const pickTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const plates = useRef<(HTMLButtonElement | null)[]>([]);
  const started = useRef(Date.now());
  const fellAt = useRef<number | undefined>(undefined);
  const llCount = useRef(Object.values(initial.lifelines).filter(Boolean).length);
  const beh = useRef({ start: Date.now(), switches: 0, hovers: {} as Record<string, number>, hoverOn: null as null | { i: number; t: number }, pickLines: 0, nudged: false, ll: [] as string[] });

  const setPhase = (p: Phase) => {
    phaseRef.current = p;
    setPhaseS(p);
  };
  const setSel = (s: number | null) => {
    selRef.current = s;
    setSelS(s);
  };
  const setPanel = (p: Panel | null | ((x: Panel | null) => Panel | null)) => {
    const next = typeof p === "function" ? p(panelRef.current) : p;
    panelRef.current = next;
    setPanelS(next);
  };
  const moodTo = (m: Mood) => {
    setMood(m);
    V()?.hostMood(m);
  };

  const showToast = (t: string, ms = 3200) => {
    setToast(t);
    setTimeout(() => setToast((x) => (x === t ? null : x)), ms);
  };

  // ------------------------------------------------------------ host voice
  const say = useCallback((text: string) => speak(text, { voice: "host", rate: HOST_CAST.rate, pitch: HOST_CAST.pitch, onAmp: stage.hostAmp }), [stage]);

  const hovers = () => Object.fromEntries(Object.entries(beh.current.hovers).map(([k, v]) => [k, Math.round(v)]));

  const host = useCallback(
    async (moment: string, extra: Record<string, unknown> = {}, o: { speak?: boolean; mood?: Mood } = {}) => {
      const tok = ++hostTok.current;
      stopSpeaking();
      if (o.mood) moodTo(o.mood);
      setSub({ who: "Dahab", text: "", live: true });
      try {
        const r = await streamPost(
          "/api/host",
          { gameId: id, moment, nerve: nerveRef.current, timeMs: Date.now() - beh.current.start, switches: beh.current.switches, hovers: hovers(), lifelinesThisQ: beh.current.ll, ...extra },
          (t) => tok === hostTok.current && setSub({ who: "Dahab", text: t, live: true })
        );
        if (tok !== hostTok.current) return "";
        const text = r.ok ? r.text : "";
        setSub({ who: "Dahab", text, live: false });
        if (r.headers.get("x-mind-game") === "1") moodTo("tease");
        if (text) lastLine.current = text;
        if (text && o.speak !== false) await say(text);
        return text;
      } catch {
        if (tok === hostTok.current) setSub((s) => ({ ...s, live: false }));
        return "";
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id, say]
  );

  // ------------------------------------------------------------ layout + scene sync
  const layout = useCallback(() => {
    const desk = window.innerWidth >= 1024;
    V()?.setFocus(desk ? 0.4 : 0.5, desk ? 0.3 : window.innerHeight > 760 ? 0.19 : 0.16);
  }, [V]);

  useEffect(() => {
    const v = V();
    if (!v) return;
    v.setMode("play");
    v.restoreLights();
    v.setGhost(lastFall ?? null);
    const gg = gRef.current;
    if (gg.status === "active") v.setStack(gg.level - 1, gg.question ? gg.level : null);
    layout();
    window.addEventListener("resize", layout);
    return () => window.removeEventListener("resize", layout);
  }, [stage.ready, stage.tier, V, layout, lastFall]);

  const syncClock = (game: GameView) => {
    const q = game.question;
    setDeadline(q && q.timeLimit && !q.frozen ? Date.now() - q.elapsedMs + q.timeLimit * 1000 : null);
  };

  const resetBeh = () => {
    beh.current = { start: Date.now(), switches: 0, hovers: {}, hoverOn: null, pickLines: 0, nudged: false, ll: [] };
  };

  // ------------------------------------------------------------ flow
  const applyQuestion = (game: GameView, fresh: boolean) => {
    const q = game.question!;
    setG(game);
    resetBeh();
    setQKey((k) => k + 1);
    setSel(null);
    setMarks(q.wrongGuess != null ? { [q.wrongGuess]: "dipped" } : {});
    setExplain(null);
    setErr(null);
    syncClock(game);
    setPhase("asking");
    const v = V();
    v?.setStack(game.level - 1, game.level);
    v?.release();
    if (game.level === 15) {
      v?.setDim(0.7);
      setLightsOut(true);
      sound.setMusic("suspense");
      sound.startHeartbeat(56);
    } else {
      sound.setMusic("play", intensity(game.level));
    }
    if (fresh) {
      sound.sting(game.level);
      if (game.level > 1) sound.whoosh(true);
      host("question", {}, { mood: game.level === 15 ? "suspense" : "idle" });
    }
  };

  const nextQ = async () => {
    if (busy.current) return;
    busy.current = true;
    hostTok.current++;
    stopSpeaking();
    setPhase("loading");
    setPanel(null);
    setExplain(null);
    setMarks({});
    setSel(null);
    try {
      const r = await api.next(id);
      busy.current = false;
      applyQuestion(r.game, true);
    } catch (e) {
      busy.current = false;
      setErr((e as Error).message);
      setPhase("revealed");
    }
  };

  // mount: intro or resume
  useEffect(() => {
    sound.setMusic("play", intensity(initial.level));
    if (initial.question) {
      applyQuestion(initial, false);
      setSub({ who: "Dahab", text: "Where were we. Ah yes: you, sweating.", live: false });
    } else {
      setPhase("intro");
      (async () => {
        await Promise.race([host("intro", {}, { mood: "tease" }), wait(15000)]);
        if (phaseRef.current === "intro") nextQ();
      })();
    }
    return () => {
      hostTok.current++;
      stopSpeaking();
      sound.stopHeartbeat();
      clearTimeout(pickTimer.current);
      V()?.setGhost(null);
      V()?.setDim(0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // nerve + nudges
  useEffect(() => {
    const t = setInterval(() => {
      const p = phaseRef.current;
      if (p !== "asking" && p !== "picked") return;
      const b = beh.current;
      const lvl = gRef.current.level;
      const lim = timeLimit(lvl);
      const el = Date.now() - b.start;
      const ratio = lim ? el / (lim * 1000) : Math.min(1, el / 60000);
      const n = Math.max(0, Math.min(1, 0.1 + lvl * 0.025 + b.switches * 0.07 + Object.keys(b.hovers).length * 0.03 + ratio * 0.35 + b.ll.length * 0.06));
      setNerve((x) => x + (n - x) * 0.4);
      const nudgeAt = lim ? lim * 1000 * 0.55 : 30000;
      if (!b.nudged && p === "asking" && !panelRef.current && el > nudgeAt && el > 9000) {
        b.nudged = true;
        host("nudge", {}, { mood: "tease" });
      }
    }, 450);
    return () => clearInterval(t);
  }, [host]);

  const rect = (i: number | null) => {
    if (i == null) return null;
    const r = plates.current[i]?.getBoundingClientRect();
    return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
  };

  // ------------------------------------------------------------ choosing
  const choose = (i: number) => {
    const p = phaseRef.current;
    if (p !== "asking" && p !== "picked") return;
    const q = gRef.current.question;
    if (!q || q.removed.includes(i) || q.wrongGuess === i) return;
    if (selRef.current === i) return;
    if (selRef.current !== null) beh.current.switches++;
    setSel(i);
    setPhase("picked");
    sound.select();
    haptic(8);
    clearTimeout(pickTimer.current);
    pickTimer.current = setTimeout(() => {
      if (selRef.current !== i || phaseRef.current !== "picked" || beh.current.pickLines >= 2) return;
      beh.current.pickLines++;
      host("pick", { choice: i }, { mood: "idle" });
    }, 750);
  };

  const hoverIn = (i: number) => {
    beh.current.hoverOn = { i, t: performance.now() };
    const r = rect(i);
    const slot = document.querySelector(".host-slot")?.getBoundingClientRect();
    if (r && slot) V()?.hostLookAt(((r.x + r.w / 2 - (slot.left + slot.width / 2)) / window.innerWidth) * 2.2, -((r.y + r.h / 2 - (slot.top + slot.height / 2)) / window.innerHeight) * 2);
  };
  const hoverOut = () => {
    const h = beh.current.hoverOn;
    if (h) beh.current.hovers[L[h.i]] = (beh.current.hovers[L[h.i]] ?? 0) + (performance.now() - h.t);
    beh.current.hoverOn = null;
    V()?.hostLookAt(0, 0);
  };

  // ------------------------------------------------------------ locking + reveal
  const submit = async (choice: number, timeout = false) => {
    if (busy.current) return;
    busy.current = true;
    clearTimeout(pickTimer.current);
    hostTok.current++;
    stopSpeaking();
    const level = gRef.current.level;
    setPhase("locked");
    setDeadline(null);
    setPanel(null);
    if (!timeout) {
      sound.lock();
      haptic([18, 40, 18]);
      setMarks((m) => ({ ...m, [choice]: "locked" }));
    } else {
      sound.powerDown();
    }
    V()?.lockIn();
    moodTo("suspense");
    sound.setMusic("suspense");
    sound.startHeartbeat(62 + nerveRef.current * 34);
    const t0 = performance.now();
    let suspense: Promise<unknown> = Promise.resolve();
    if (!timeout && level >= 6) {
      try {
        const tok = ++hostTok.current;
        setSub({ who: "Dahab", text: "", live: true });
        const s = await openStream("/api/host", { gameId: id, moment: "suspense", choice, nerve: nerveRef.current, timeMs: Date.now() - beh.current.start, switches: beh.current.switches, hovers: hovers() }, (t) => tok === hostTok.current && setSub({ who: "Dahab", text: t, live: true }));
        suspense = s.done.then(async (text) => {
          if (tok !== hostTok.current) return;
          setSub({ who: "Dahab", text, live: false });
          if (text) {
            lastLine.current = text;
            await say(text);
          }
        });
      } catch {}
    } else if (!timeout) {
      setSub({ who: "Dahab", text: "", live: false });
    }
    let res: { result: AnswerResult; game: GameView };
    try {
      res = await api.answer(id, choice, { timeMs: Date.now() - beh.current.start, switches: beh.current.switches, hovers: hovers(), timeout });
    } catch (e) {
      busy.current = false;
      sound.stopHeartbeat();
      V()?.release();
      setErr((e as Error).message);
      setMarks((m) => {
        const n = { ...m };
        delete n[choice];
        return n;
      });
      setPhase("picked");
      return;
    }
    const drag = timeout ? 700 : res.result.dragMs;
    setTimeout(() => sound.setHeartRate(84 + nerveRef.current * 40), drag * 0.55);
    await wait(Math.max(0, drag - (performance.now() - t0)));
    if (!timeout && level >= 6) await Promise.race([suspense, wait(3800)]);
    hostTok.current++;
    sound.stopHeartbeat();
    stopSpeaking();
    busy.current = false;
    reveal(res, choice, timeout);
  };

  const lock = () => {
    if (phaseRef.current !== "picked" || selRef.current == null) return;
    submit(selRef.current);
  };

  const onTimeout = () => {
    const p = phaseRef.current;
    if (p !== "asking" && p !== "picked") return;
    const q = gRef.current.question;
    if (!q) return;
    const live = [0, 1, 2, 3].find((i) => !q.removed.includes(i) && q.wrongGuess !== i) ?? 0;
    submit(selRef.current ?? live, true);
  };

  const million = () => {
    const v = V();
    const fx = stage.fx();
    v?.million();
    sound.ching(true);
    setTimeout(() => sound.ching(true), 900);
    sound.applause(9, 40);
    fx?.flash("255,226,150", 0.5);
    fx?.confetti(220);
    setTimeout(() => fx?.confetti(160), 2600);
    setTimeout(() => fx?.confetti(160), 5400);
    haptic([60, 40, 60, 40, 200]);
  };

  const reveal = (res: { result: AnswerResult; game: GameView }, choice: number, timeout: boolean) => {
    const r = res.result;
    const v = V();
    const fx = stage.fx();
    const level = r.level;
    if (r.retry) {
      setG(res.game);
      syncClock(res.game);
      setMarks({ [choice]: "dipped" });
      const rc = rect(choice);
      if (rc) fx?.shatter(rc, "120,46,40");
      sound.shatter();
      haptic(50);
      v?.release();
      sound.setMusic("play", intensity(level));
      setSel(null);
      setPhase("asking");
      host("retry", {}, { mood: "shock" });
      return;
    }
    setG((prev) => ({ ...res.game, question: res.game.question ?? prev.question }));
    setLightsOut(false);
    const ci = r.correctIndex!;
    setExplain({ correct: r.correct, text: r.explanation ?? "", timedOut: !!r.timedOut });
    if (r.correct) {
      setReached(level);
      setMarks({ [choice]: "correct" });
      sound.ching(level >= 10);
      haptic([30, 30, 70]);
      const rc = rect(choice);
      const arrive = () => {
        v?.revealCorrect(level);
        v?.setStack(level, null);
        sound.coinShower(6 + level * 2);
      };
      if (rc && fx) {
        fx.edgeSparks(rc, 36 + level * 4);
        if (v) fx.deposit(rc, v.projectLayer(level), 16 + level * 2, arrive);
        else {
          fx.sparksAt({ x: rc.x + rc.w / 2, y: rc.y }, 60 + level * 6);
          sound.coinShower(6 + level * 2);
        }
      } else arrive();
      // rivals passed
      const prev = level > 1 ? LADDER[level - 2] : 0;
      const passed = rivals.filter((x) => x.best > 0 && x.best >= prev && x.best < r.prize);
      if (passed.length) showToast(`You just passed ${passed.map((x) => x.name).join(" and ")}'s best.`);
      if (r.status === "won") {
        setPhase("over");
        setTimeout(million, 700);
        host("million", {}, { mood: "shock" });
      } else if (r.safeHaven) {
        setPhase("revealed");
        setTimeout(() => {
          v?.safeHaven();
          fx?.confetti(70);
          sound.applause(3, 26);
        }, 1000);
        host("safe", {}, { mood: "joy" });
        sound.setMusic("play", intensity(level + 1));
      } else {
        setPhase("revealed");
        if (level >= 8) sound.applause(2, 16);
        host("reveal", {}, { mood: "joy" });
        sound.setMusic("play", intensity(level + 1));
      }
    } else {
      fellAt.current = level;
      setMarks({ ...(timeout ? {} : { [choice]: "wrong" as Mark }), [ci]: "reveal" });
      const rc = timeout ? null : rect(choice);
      if (rc) fx?.shatter(rc);
      sound.shatter();
      sound.powerDown();
      setTimeout(() => sound.gasp(), 260);
      haptic([80, 50, 160]);
      const fallTo = r.prize >= LADDER[9] ? 10 : r.prize >= LADDER[4] ? 5 : 0;
      v?.revealWrong(fallTo);
      sound.setMusic("off");
      setPhase("over");
      host("reveal", {}, { mood: "sad" });
    }
  };

  // ------------------------------------------------------------ walking away
  const doWalk = async () => {
    if (busy.current) return;
    busy.current = true;
    clearTimeout(pickTimer.current);
    hostTok.current++;
    stopSpeaking();
    setPanel(null);
    setDeadline(null);
    try {
      const r = await api.walk(id);
      setG((prev) => ({ ...r.game, question: r.game.question ?? prev.question }));
      if (r.result.correctIndex != null) {
        setMarks({ [r.result.correctIndex]: "reveal" });
        setExplain({ correct: true, walked: true, text: r.result.explanation ?? "" });
      }
      V()?.setStack(gRef.current.level - 1, null);
      V()?.release();
      V()?.setDim(0);
      setLightsOut(false);
      sound.stopHeartbeat();
      sound.setMusic("title");
      sound.whoosh(false);
      sound.coinShower(8, 1);
      setPhase("over");
      busy.current = false;
      host("walk", {}, { mood: "tease" });
    } catch (e) {
      busy.current = false;
      setErr((e as Error).message);
    }
  };

  // ------------------------------------------------------------ lifelines
  const useLL = async (t: Lifeline) => {
    const p = phaseRef.current;
    if ((p !== "asking" && p !== "picked") || busy.current || gRef.current.lifelines[t]) return;
    if (t === "phone") {
      setPanel({ kind: "friends" });
      return;
    }
    busy.current = true;
    sound.lifeline();
    haptic(12);
    beh.current.ll.push(t);
    llCount.current++;
    try {
      const before = gRef.current.question;
      const r = await api.lifeline(id, t);
      busy.current = false;
      if (t === "swap") {
        applyQuestion(r.game, false);
        sound.sting(r.game.level);
        sound.whoosh(true);
        beh.current.ll.push("swap");
        host("lifeline", { lifeline: "swap" }, { mood: "tease" });
        return;
      }
      setG(r.game);
      syncClock(r.game);
      const bonus = LIFELINE_BONUS_S[t];
      if (bonus && r.game.question?.timeLimit && !r.game.question.frozen) showToast(`Clock paused: +${bonus}s`, 1800);
      if (t === "fifty") {
        const fresh = (r.payload.removed ?? []).filter((i) => !before?.removed.includes(i));
        fresh.forEach((i) => {
          const rc = rect(i);
          if (rc) stage.fx()?.sparksAt({ x: rc.x + rc.w / 2, y: rc.y + rc.h / 2 }, 22, ["#8B8577", "#d9a93e", "#5a4524"], 180);
        });
        if (selRef.current != null && fresh.includes(selRef.current)) {
          setSel(null);
          setPhase("asking");
        }
        host("lifeline", { lifeline: t }, { mood: "tease" });
      } else if (t === "audience") {
        setPanel({ kind: "audience", poll: r.payload.poll ?? [0, 0, 0, 0] });
        sound.applause(1.4, 22);
        host("lifeline", { lifeline: t }, { mood: "idle" });
      } else if (t === "expert") {
        runExpert();
      } else if (t === "double") {
        showToast("Double Dip armed: one wrong guess is forgiven on this question.");
        host("lifeline", { lifeline: t }, { mood: "tease" });
      } else if (t === "freeze") {
        showToast("Clock stopped for this question.");
        host("lifeline", { lifeline: t }, { mood: "idle" });
      }
    } catch (e) {
      busy.current = false;
      setErr((e as Error).message);
    }
  };

  const runExpert = async () => {
    hostTok.current++;
    stopSpeaking();
    setSub({ who: EXPERT_CAST.name, text: "", live: false });
    setPanel({ kind: "expert", text: "", done: false });
    const r = await streamPost("/api/expert", { gameId: id }, (t) => setPanel((p) => (p?.kind === "expert" ? { ...p, text: t } : p)));
    const m = r.text.match(/My answer:\s*([ABCD])\.?\s*Confidence:\s*(\d+)%/i);
    const answer = m ? L.indexOf(m[1].toUpperCase()) : Number(r.headers.get("x-expert-answer") ?? -1);
    const confidence = m ? Number(m[2]) : Number(r.headers.get("x-expert-confidence") ?? 0);
    setPanel((p) => (p?.kind === "expert" ? { ...p, text: r.text, done: true, answer: answer >= 0 ? answer : undefined, confidence: confidence || undefined } : p));
    if (r.text) speak(r.text, { voice: "expert", rate: EXPERT_CAST.rate, pitch: EXPERT_CAST.pitch });
  };

  const callFriend = async (fid: string) => {
    if (busy.current) return;
    busy.current = true;
    beh.current.ll.push("phone");
    llCount.current++;
    hostTok.current++;
    stopSpeaking();
    setPanel({ kind: "phone", friendId: fid, lines: [], endsAt: Date.now() + 33000, busy: true, ringing: true });
    sound.ring();
    haptic([30, 60, 30]);
    try {
      const r = await api.lifeline(id, "phone", fid);
      setG(r.game);
      syncClock(r.game);
    } catch (e) {
      busy.current = false;
      setPanel(null);
      setErr((e as Error).message);
      return;
    }
    busy.current = false;
    await wait(1400);
    setPanel((p) => (p?.kind === "phone" ? { ...p, ringing: false, endsAt: Date.now() + 30000 } : p));
    friendSay(fid, []);
  };

  const friendSay = async (fid: string, history: { who: "you" | "friend"; text: string }[]) => {
    const f = FRIEND_CAST.find((x) => x.id === fid)!;
    setPanel((p) => (p?.kind === "phone" ? { ...p, busy: true, lines: [...p.lines, { who: "friend", text: "", live: true }] } : p));
    const setLast = (text: string, live: boolean) =>
      setPanel((p) => {
        if (p?.kind !== "phone") return p;
        const lines = [...p.lines];
        lines[lines.length - 1] = { who: "friend", text, live };
        return { ...p, lines, busy: live };
      });
    const r = await streamPost("/api/friend", { gameId: id, history }, (t) => setLast(t, true));
    const text = r.ok ? r.text : r.text || "The line went dead.";
    setLast(text, false);
    if (r.ok && text) speak(text, { voice: fid, rate: f.rate, pitch: f.pitch });
  };

  const sendToFriend = (text: string) => {
    const p = panelRef.current;
    if (p?.kind !== "phone" || p.busy || Date.now() > p.endsAt || !text.trim()) return;
    if (p.lines.filter((l) => l.who === "friend").length >= 4) return;
    const history = [...p.lines.filter((l) => !l.live).map((l) => ({ who: l.who, text: l.text })), { who: "you" as const, text: text.trim().slice(0, 200) }];
    setPanel({ ...p, lines: [...p.lines, { who: "you", text: text.trim() }] });
    stopSpeaking();
    friendSay(p.friendId, history);
  };

  // ------------------------------------------------------------ finish
  const finish = () => {
    const gg = gRef.current;
    const outcome: EndInfo["outcome"] = gg.status === "won" ? "won" : gg.status === "walked" ? "walked" : gg.status === "timeout" ? "timeout" : "lost";
    stopSpeaking();
    onEnd({ game: gg, outcome, prize: gg.prize, reached, fellAt: fellAt.current, quote: lastLine.current, ms: Date.now() - started.current, lifelinesUsed: llCount.current });
  };

  // keyboard
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      const map: Record<string, number> = { "1": 0, "2": 1, "3": 2, "4": 3, a: 0, b: 1, c: 2, d: 3 };
      const key = e.key.toLowerCase();
      if (key in map) choose(map[key]);
      else if (key === "enter") {
        if (phaseRef.current === "picked") lock();
        else if (phaseRef.current === "revealed") nextQ();
      } else if (key === "escape") setPanel(null);
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  // ------------------------------------------------------------ render
  const q = g.question;
  const level = g.level;
  const banked = phase === "over" ? reached : level - 1;
  const playingFor = prizeFor(level);
  const walkPrize = prizeFor(level - 1);
  const canAct = phase === "asking" || phase === "picked";
  const untimed = !q?.timeLimit;
  const rivalTags = rivals
    .map((r) => ({ name: r.name, level: LADDER.findIndex((v) => v === r.best) + 1 }))
    .filter((t) => t.level > 0);

  return (
    <div className={`game phase-${phase} ${lightsOut ? "is-lightsout" : ""} ${panel ? "has-panel" : ""}`}>
      <header className="topbar">
        <button className="brand-mini" onClick={() => (phase === "over" ? onQuit() : setPanel({ kind: "leave" }))} aria-label="Leave the vault">
          <span className="brand-mini__cc">Ching Ching</span>
        </button>
        <div className="topbar__who">
          {partyName ? <span className="who-turn">{partyName}&rsquo;s turn</span> : g.mode === "daily" ? <span className="who-turn">Daily Vault</span> : g.topic ? <span className="who-turn">Custom: {g.topic}</span> : null}
        </div>
        <div className="topbar__stakes">
          <div className="stake">
            <span className="stake__l">{phase === "over" ? "Banked" : `Question ${level}`}</span>
            <span className="stake__v">{phase === "over" ? `AED ${g.prize.toLocaleString("en-US")}` : `AED ${playingFor.toLocaleString("en-US")}`}</span>
          </div>
          {phase !== "over" && (
            <div className="stake stake--quiet">
              <span className="stake__l">Banked</span>
              <span className="stake__v">AED {walkPrize.toLocaleString("en-US")}</span>
            </div>
          )}
        </div>
        <button className="icon-btn ladder-toggle" onClick={() => setLadderOpen((o) => !o)} aria-label="Show the prize ladder" aria-expanded={ladderOpen}>
          <Glyph name="ladder" />
        </button>
      </header>

      <aside className={`ladder-col ${ladderOpen ? "is-open" : ""}`} onClick={() => setLadderOpen(false)}>
        <Ladder level={phase === "over" ? 0 : level} banked={banked} fell={fellAt.current} />
        {rivalTags.length > 0 && (
          <ul className="rival-tags" aria-label="Friends' best">
            {rivalTags.slice(0, 4).map((t) => (
              <li key={t.name} style={{ ["--lv" as string]: t.level }}>
                {t.name}
              </li>
            ))}
          </ul>
        )}
      </aside>

      <div className="host-area">
        <HostSlot mood={mood} />
        <Nerve value={nerve} />
      </div>

      <section className="deck" aria-live="polite">
        <div className={`sub ${sub.live ? "is-live" : ""} ${sub.text ? "" : "is-empty"}`}>
          <span className="sub__who">{sub.who}</span>
          <p className="sub__text">
            {sub.text}
            {sub.live && <i className="caret" />}
          </p>
        </div>

        {err && (
          <div className="err" role="alert">
            {err}
            <button className="btn-text" onClick={() => setErr(null)}>
              Dismiss
            </button>
          </div>
        )}

        {panel && (
          <PanelView
            panel={panel}
            question={q}
            onClose={() => {
              stopSpeaking();
              setPanel(null);
            }}
            onCall={callFriend}
            onSend={sendToFriend}
            onWalk={doWalk}
            walkPrize={walkPrize}
            level={level}
            onLeave={() => {
              stopSpeaking();
              onQuit();
            }}
          />
        )}

        {phase === "intro" && (
          <div className="intro-cta">
            <button
              className="btn-line"
              onClick={() => {
                hostTok.current++;
                stopSpeaking();
                nextQ();
              }}
            >
              <span>Skip the intro</span>
            </button>
          </div>
        )}

        {phase === "loading" && !q && <div className="loading-plate" aria-label="Loading the question" />}

        {q && (
          <>
            {phase !== "over" && phase !== "revealed" && <Lifelines used={g.lifelines} disabled={!canAct} onUse={useLL} armed={q.doubleDip === "armed"} untimed={untimed} />}
            <div className={`qplate ${phase === "loading" ? "is-dim" : ""}`} key={qKey}>
              <Fuse deadline={canAct ? deadline : null} limit={phase === "revealed" || phase === "over" ? null : q.timeLimit} frozen={q.frozen} onTimeout={onTimeout} paused={!canAct} />
              <div className="qplate__face">
                <div className="qplate__meta">
                  <span className="qplate__cat">{q.category}</span>
                  <span className="qplate__for">
                    Question {q.level} · AED {prizeFor(q.level).toLocaleString("en-US")}
                  </span>
                </div>
                <h2 className="qplate__text">{q.text}</h2>
              </div>
            </div>
            <div className="answers" role="group" aria-label="Answers">
              {q.options.map((o, i) => {
                const removed = q.removed.includes(i);
                const mark = marks[i] ?? (removed ? "removed" : sel === i ? "picked" : "idle");
                return (
                  <button
                    key={i}
                    ref={(el) => {
                      plates.current[i] = el;
                    }}
                    className={`ingot is-${mark}`}
                    style={{ ["--i" as string]: i }}
                    disabled={removed || marks[i] === "dipped" || !canAct}
                    onClick={() => choose(i)}
                    onPointerEnter={() => {
                      if (canAct && !removed) {
                        sound.hover();
                        hoverIn(i);
                      }
                    }}
                    onPointerLeave={hoverOut}
                    aria-pressed={sel === i}
                    aria-label={`${L[i]}: ${removed ? "removed" : o}`}
                  >
                    <span className="ingot__face">
                      <span className="hallmark">{L[i]}</span>
                      <span className="ingot__text">{removed ? "" : o}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        {explain && explain.text && (
          <div className={`why ${explain.correct && !explain.walked ? "why--right" : "why--wrong"}`}>
            <span className="why__l">{explain.walked ? "The answer was" : explain.correct ? "Why it's right" : explain.timedOut ? "Out of time" : "The answer was"}</span>
            <p>{explain.text}</p>
          </div>
        )}

        <div className="actions">
          {phase === "picked" && sel != null && (
            <button className="btn-gold btn-lock" onClick={lock}>
              <span>Lock in {L[sel]}</span>
            </button>
          )}
          {phase === "revealed" && (
            <button className="btn-gold" onClick={nextQ}>
              <span>Next: AED {prizeFor(level).toLocaleString("en-US")}</span>
            </button>
          )}
          {phase === "over" && (
            <button className="btn-gold" onClick={finish}>
              <span>{g.status === "won" ? "Collect the million" : "See how you did"}</span>
            </button>
          )}
          {(canAct || phase === "revealed") && (
            <button className="btn-text walk" onClick={() => setPanel({ kind: "walk" })}>
              Walk away with AED {walkPrize.toLocaleString("en-US")}
            </button>
          )}
        </div>
      </section>

      {toast && (
        <div className="toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- panels
function PanelView({
  panel,
  question,
  onClose,
  onCall,
  onSend,
  onWalk,
  onLeave,
  walkPrize,
  level,
}: {
  panel: Panel;
  question: GameView["question"];
  onClose: () => void;
  onCall: (id: string) => void;
  onSend: (t: string) => void;
  onWalk: () => void;
  onLeave: () => void;
  walkPrize: number;
  level: number;
}) {
  const [msg, setMsg] = useState("");
  const [, force] = useState(0);
  useEffect(() => {
    if (panel.kind !== "phone") return;
    const t = setInterval(() => force((x) => x + 1), 250);
    return () => clearInterval(t);
  }, [panel.kind]);
  const scroller = useRef<HTMLOListElement>(null);
  useEffect(() => {
    scroller.current?.scrollTo({ top: 99999 });
  });

  if (panel.kind === "friends")
    return (
      <div className="panel panel--friends">
        <div className="panel__head">
          <h3>Who are you calling?</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Glyph name="close" />
          </button>
        </div>
        <ul className="friends">
          {FRIEND_CAST.map((f) => (
            <li key={f.id}>
              <button className="friend" onClick={() => onCall(f.id)}>
                <span className="medallion">{f.initials}</span>
                <span className="friend__name">{f.name}</span>
                <span className="friend__role">{f.role}</span>
                <span className="friend__tag">{f.tagline}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    );

  if (panel.kind === "phone") {
    const f = FRIEND_CAST.find((x) => x.id === panel.friendId)!;
    const left = Math.max(0, Math.ceil((panel.endsAt - Date.now()) / 1000));
    const dead = !panel.ringing && left <= 0;
    const turns = panel.lines.filter((l) => l.who === "friend").length;
    const canTalk = !panel.busy && !dead && !panel.ringing && turns < 4;
    return (
      <div className="panel panel--phone">
        <div className="panel__head">
          <h3>
            <span className={`line-dot ${dead ? "is-dead" : ""}`} />
            {panel.ringing ? `Calling ${f.name}…` : dead ? "Line closed" : `On the line: ${f.name}`}
          </h3>
          <span className="phone__clock">{panel.ringing ? "" : `0:${String(left).padStart(2, "0")}`}</span>
          <button className="icon-btn" onClick={onClose} aria-label="Hang up">
            <Glyph name="close" />
          </button>
        </div>
        <ol className="transcript" ref={scroller}>
          {panel.lines.map((l, i) => (
            <li key={i} className={`tline tline--${l.who}`}>
              <span className="tline__who">{l.who === "you" ? "You" : f.name.split(" ").pop()}</span>
              <span className="tline__text">
                {l.text}
                {l.live && <i className="caret" />}
              </span>
            </li>
          ))}
        </ol>
        {!panel.ringing && (
          <form
            className="talk"
            onSubmit={(e) => {
              e.preventDefault();
              onSend(msg);
              setMsg("");
            }}
          >
            <div className="talk__quick">
              {["Are you sure?", "What about the others?", "How sure, out of 100?"].map((t) => (
                <button type="button" key={t} className="btn-text" disabled={!canTalk} onClick={() => onSend(t)}>
                  {t}
                </button>
              ))}
            </div>
            <div className="talk__row">
              <input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder={dead ? "The line is closed" : "Say something"} disabled={!canTalk} maxLength={200} aria-label="Message your friend" />
              <button className="btn-line btn-sm" disabled={!canTalk || !msg.trim()}>
                <span>Send</span>
              </button>
            </div>
          </form>
        )}
      </div>
    );
  }

  if (panel.kind === "audience") {
    const max = Math.max(1, ...panel.poll);
    return (
      <div className="panel panel--audience">
        <div className="panel__head">
          <h3>The studio voted</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Glyph name="close" />
          </button>
        </div>
        <div className="poll">
          {panel.poll.map((p, i) => (
            <div key={i} className={`poll__col ${question?.removed.includes(i) ? "is-out" : ""}`}>
              <span className="poll__pct">{question?.removed.includes(i) ? "" : `${p}%`}</span>
              <span className="poll__bar" style={{ ["--h" as string]: p / max, ["--d" as string]: `${i * 90}ms` }} />
              <span className="poll__l">{L[i]}</span>
            </div>
          ))}
        </div>
        <p className="panel__note">{level >= 11 ? "At this height the crowd is mostly guessing." : level >= 6 ? "The crowd gets shakier from here." : "Early questions: the crowd is usually right."}</p>
      </div>
    );
  }

  if (panel.kind === "expert")
    return (
      <div className="panel panel--expert">
        <div className="panel__head">
          <h3>
            {EXPERT_CAST.name} <span className="panel__sub">{EXPERT_CAST.role}</span>
          </h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Glyph name="close" />
          </button>
        </div>
        <p className="expert__text">
          {panel.text.replace(/\n?My answer:[\s\S]*$/i, "")}
          {!panel.done && <i className="caret" />}
        </p>
        {panel.done && panel.answer != null && (
          <div className="verdict">
            <span className="hallmark hallmark--lg">{L[panel.answer]}</span>
            <div className="gauge" aria-label={`Confidence ${panel.confidence}%`}>
              <span className="gauge__l">Confidence</span>
              <span className="gauge__track">
                <span className="gauge__fill" style={{ ["--c" as string]: (panel.confidence ?? 0) / 100 }} />
              </span>
              <span className="gauge__v">{panel.confidence}%</span>
            </div>
          </div>
        )}
      </div>
    );

  if (panel.kind === "walk")
    return (
      <div className="panel panel--confirm">
        <h3>Walk away with AED {walkPrize.toLocaleString("en-US")}?</h3>
        <p>
          You&rsquo;d give up a shot at AED {prizeFor(level).toLocaleString("en-US")}.{level > 1 && ` Get it wrong and you'd keep AED ${(level > 10 ? LADDER[9] : level > 5 ? LADDER[4] : 0).toLocaleString("en-US")}.`}
        </p>
        <div className="confirm__row">
          <button className="btn-gold" onClick={onWalk}>
            <span>Walk with AED {walkPrize.toLocaleString("en-US")}</span>
          </button>
          <button className="btn-text" onClick={onClose}>
            Keep playing
          </button>
        </div>
      </div>
    );

  return (
    <div className="panel panel--confirm">
      <h3>Leave the vault?</h3>
      <p>This run ends here and nothing is banked.</p>
      <div className="confirm__row">
        <button className="btn-line" onClick={onLeave}>
          <span>Leave</span>
        </button>
        <button className="btn-text" onClick={onClose}>
          Stay
        </button>
      </div>
    </div>
  );
}

export { LIFELINE_INFO };
