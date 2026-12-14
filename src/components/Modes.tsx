"use client";
import { useEffect, useRef, useState } from "react";
import type { GameView } from "@/lib/ladder";
import { api } from "@/client/api";
import { sound } from "@/client/audio";
import type { EndInfo } from "./Game";
import { Glyph } from "./parts";

const fmt = (n: number) => n.toLocaleString("en-US");

// ---------------------------------------------------------------- custom topic
const IDEAS = ["Formula 1 in the 2000s", "Shah Rukh Khan films", "The Dubai Metro", "Premier League 2010s", "Ancient Egypt", "Pixar films", "Arabic coffee and dates", "Space missions"];
const STAGES: [string, string][] = [
  ["writing", "Writing twenty questions"],
  ["checking", "Fact-checking every one, blind"],
  ["minting", "Minting your vault"],
];

export function CustomTopic({ onStart, onBack }: { onStart: (g: GameView) => void; onBack: () => void }) {
  const [topic, setTopic] = useState("");
  const [stage, setStage] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [t0, setT0] = useState(0);
  const [, tick] = useState(0);
  const [available, setAvailable] = useState(true);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api.customAvailable().then((r) => setAvailable(r.available)).catch(() => {});
    input.current?.focus();
  }, []);
  useEffect(() => {
    if (!stage) return;
    const i = setInterval(() => tick((x) => x + 1), 500);
    return () => clearInterval(i);
  }, [stage]);

  const go = async (t = topic) => {
    const clean = t.trim();
    if (clean.length < 3 || stage) return;
    setTopic(clean);
    setErr(null);
    setStage("writing");
    setT0(Date.now());
    sound.lifeline();
    try {
      const r = await fetch("/api/custom", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ topic: clean }) });
      if (!r.ok || !r.body) {
        const j = await r.json().catch(() => ({}));
        throw new Error(j.error ?? "Couldn't mint that vault.");
      }
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const l of lines) {
          if (!l.trim()) continue;
          const m = JSON.parse(l);
          if (m.stage) setStage(m.stage);
          if (m.error) throw new Error(m.error);
          if (m.game) {
            sound.ching();
            onStart(m.game);
            return;
          }
        }
      }
      throw new Error("The vault printer went quiet. Try again.");
    } catch (e) {
      setErr((e as Error).message);
      setStage(null);
    }
  };

  const idx = STAGES.findIndex(([k]) => k === stage);
  const secs = stage ? Math.round((Date.now() - t0) / 1000) : 0;
  return (
    <div className="mode-screen">
      <button className="back" onClick={onBack} disabled={!!stage}>
        Back
      </button>
      <h1 className="mode-screen__title">Custom vault</h1>
      <p className="mode-screen__lede">Name any subject. We write fifteen questions on it, fact-check each one without peeking at the answer, and drop the doubtful ones.</p>
      {!available && <p className="err">Custom vaults are resting for today. Classic and the Daily Vault still work.</p>}
      <form
        className="topic"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <label htmlFor="topic" className="field__l">
          Subject
        </label>
        <div className="topic__row">
          <input id="topic" ref={input} value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={60} placeholder="e.g. Bollywood villains" disabled={!!stage || !available} autoComplete="off" />
          <button className="btn-gold" disabled={!!stage || topic.trim().length < 3 || !available}>
            <span>Mint it</span>
          </button>
        </div>
      </form>
      {!stage && (
        <div className="ideas">
          <span className="ideas__l">Or try</span>
          {IDEAS.map((i) => (
            <button key={i} className="btn-text" onClick={() => go(i)} disabled={!available}>
              {i}
            </button>
          ))}
        </div>
      )}
      {stage && (
        <ol className="minting" aria-live="polite">
          {STAGES.map(([k, label], i) => (
            <li key={k} className={i < idx ? "is-done" : i === idx ? "is-now" : ""}>
              <span className="minting__bar">
                <span />
              </span>
              {label}
            </li>
          ))}
          <li className="minting__time">{secs}s. This takes about a minute.</li>
        </ol>
      )}
      {err && (
        <p className="err" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- party
export type PartyState = { partyId: string; games: GameView[]; results: Record<string, EndInfo>; turn: number };

export function PartySetup({ onReady, onBack }: { onReady: (p: PartyState) => void; onBack: () => void }) {
  const [names, setNames] = useState(["", ""]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const clean = names.map((n) => n.trim()).filter(Boolean);
  const start = async () => {
    if (clean.length < 2) return setErr("Add at least two players.");
    setBusy(true);
    try {
      const r = await api.party(clean);
      onReady({ partyId: r.partyId, games: r.games, results: {}, turn: 0 });
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="mode-screen">
      <button className="back" onClick={onBack}>
        Back
      </button>
      <h1 className="mode-screen__title">Party night</h1>
      <p className="mode-screen__lede">Two to eight players, one phone. Everyone plays their own run; the biggest bank takes the night.</p>
      <ol className="party-names">
        {names.map((n, i) => (
          <li key={i}>
            <label className="field__l" htmlFor={`p${i}`}>
              Player {i + 1}
            </label>
            <div className="party-names__row">
              <input id={`p${i}`} value={n} maxLength={18} placeholder="Name" onChange={(e) => setNames((a) => a.map((x, k) => (k === i ? e.target.value : x)))} />
              {names.length > 2 && (
                <button className="icon-btn" aria-label={`Remove player ${i + 1}`} onClick={() => setNames((a) => a.filter((_, k) => k !== i))}>
                  <Glyph name="close" />
                </button>
              )}
            </div>
          </li>
        ))}
      </ol>
      {names.length < 8 && (
        <button className="btn-text" onClick={() => setNames((a) => [...a, ""])}>
          Add a player
        </button>
      )}
      {err && <p className="err">{err}</p>}
      <div className="mode-screen__go">
        <button className="btn-gold" disabled={busy || clean.length < 2} onClick={start}>
          <span>Start the party</span>
        </button>
      </div>
    </div>
  );
}

export function PartyHub({ party, onPlay, onHome, onNewParty }: { party: PartyState; onPlay: (g: GameView) => void; onHome: () => void; onNewParty: () => void }) {
  const next = party.games[party.turn];
  const done = party.turn >= party.games.length;
  const ranked = [...party.games].map((g) => ({ g, r: party.results[g.id] })).sort((a, b) => (b.r?.prize ?? -1) - (a.r?.prize ?? -1));
  const leader = done ? ranked[0] : null;
  return (
    <div className="mode-screen party-hub">
      {done && leader?.r ? (
        <>
          <p className="mode-screen__kicker">Tonight&rsquo;s winner</p>
          <h1 className="mode-screen__title">{leader.g.playerName}</h1>
          <p className="party-hub__win">AED {fmt(leader.r.prize)}</p>
        </>
      ) : (
        <>
          <p className="mode-screen__kicker">Pass the phone to</p>
          <h1 className="mode-screen__title">{next?.playerName}</h1>
        </>
      )}
      <ol className="scoreboard">
        {(done ? ranked : party.games.map((g) => ({ g, r: party.results[g.id] }))).map(({ g, r }, i) => (
          <li key={g.id} className={!done && g.id === next?.id ? "is-up" : ""}>
            <span className="scoreboard__n">{done ? i + 1 : ""}</span>
            <span className="scoreboard__name">{g.playerName}</span>
            <span className="scoreboard__v">{r ? `AED ${fmt(r.prize)}` : g.id === next?.id ? "Up next" : "Waiting"}</span>
          </li>
        ))}
      </ol>
      <div className="mode-screen__go">
        {done ? (
          <>
            <button className="btn-gold" onClick={onNewParty}>
              <span>New party</span>
            </button>
            <button className="btn-text" onClick={onHome}>
              Home
            </button>
          </>
        ) : (
          <>
            <button className="btn-gold" onClick={() => onPlay(next)}>
              <span>I&rsquo;m {next?.playerName}. Start</span>
            </button>
            <button className="btn-text" onClick={onHome}>
              End the party
            </button>
          </>
        )}
      </div>
    </div>
  );
}
