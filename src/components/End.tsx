"use client";
import { useEffect, useState } from "react";
import { LADDER } from "@/lib/ladder";
import { api } from "@/client/api";
import { drawCard, shareCard, type CardData } from "@/client/share";
import { sound } from "@/client/audio";
import { useStage } from "./Stage";
import { HostSlot } from "./parts";
import type { EndInfo } from "./Game";

const fmt = (n: number) => n.toLocaleString("en-US");

export function outcomeLine(i: EndInfo) {
  if (i.outcome === "won") return "Took the million.";
  if (i.outcome === "walked") return `Walked away before question ${i.reached + 1}.`;
  if (i.outcome === "timeout") return `Ran out of time on question ${i.fellAt}.`;
  return `Fell on question ${i.fellAt}${i.prize ? ", caught by the safety net" : ""}.`;
}

function mins(ms: number) {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function End({
  info,
  guest,
  playerName,
  day,
  primaryLabel,
  onPrimary,
  onHome,
  onBoard,
  onSave,
}: {
  info: EndInfo;
  guest: boolean;
  playerName?: string | null;
  day: string;
  primaryLabel: string;
  onPrimary: () => void;
  onHome: () => void;
  onBoard: () => void;
  onSave: () => void;
}) {
  const stage = useStage();
  const [preview, setPreview] = useState<string | null>(null);
  const [shareState, setShareState] = useState<string | null>(null);
  const card: CardData = {
    prize: info.prize,
    reached: info.reached,
    outcome: info.outcome,
    fellAt: info.fellAt,
    quote: info.quote,
    name: info.game.playerName ?? playerName,
    mode: info.game.mode,
    date: day,
  };

  useEffect(() => {
    const v = stage.vault();
    v?.setMode("end");
    const lit = info.prize ? LADDER.indexOf(info.prize) + 1 : 0;
    v?.setStack(lit, null);
    v?.restoreLights();
    v?.setDim(0);
    if (info.outcome !== "won") sound.setMusic("title");
    let alive = true;
    drawCard(card).then((c) => alive && setPreview(c.toDataURL("image/png")));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage.ready]);

  const share = async () => {
    setShareState("Preparing your card…");
    const r = await shareCard(card);
    setShareState(r === "shared" ? "Shared." : r === "downloaded" ? "Card saved to your downloads." : null);
    if (r !== "cancelled") api.share(info.game.id);
  };

  return (
    <div className={`end end--${info.outcome}`}>
      <div className="end__host">
        <HostSlot mood={info.outcome === "won" ? "joy" : info.outcome === "walked" ? "tease" : "sad"} className="host-slot--end" />
      </div>
      <div className="end__main">
        <p className="end__outcome">{outcomeLine(info)}</p>
        <div className="end__prize">
          <span className="end__aed">AED</span>
          <span className="end__num">{fmt(info.prize)}</span>
        </div>
        {info.quote && (
          <blockquote className="end__quote">
            <p>{info.quote}</p>
            <cite>Dahab</cite>
          </blockquote>
        )}
        <dl className="end__stats">
          <div>
            <dt>Questions cleared</dt>
            <dd>{info.reached} of 15</dd>
          </div>
          <div>
            <dt>Time in the vault</dt>
            <dd>{mins(info.ms)}</dd>
          </div>
          <div>
            <dt>Lifelines used</dt>
            <dd>{info.lifelinesUsed} of 7</dd>
          </div>
        </dl>
        <div className="end__actions">
          <button className="btn-gold" onClick={onPrimary}>
            <span>{primaryLabel}</span>
          </button>
          <button className="btn-line" onClick={share}>
            <span>Share your card</span>
          </button>
          <button className="btn-text" onClick={onBoard}>
            Leaderboard
          </button>
          <button className="btn-text" onClick={onHome}>
            Home
          </button>
        </div>
        {shareState && <p className="end__note">{shareState}</p>}
        {guest && info.prize > 0 && info.game.mode !== "party" && (
          <p className="end__save">
            This run isn&rsquo;t on the leaderboard yet.{" "}
            <button className="btn-text" onClick={onSave}>
              Create your vault to keep it
            </button>
          </p>
        )}
      </div>
      {preview && (
        <figure className="end__card">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={preview} alt="Your share card" width={1080} height={1350} />
        </figure>
      )}
    </div>
  );
}
