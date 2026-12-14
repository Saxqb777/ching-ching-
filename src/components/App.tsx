"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { GameView } from "@/lib/ladder";
import { api } from "@/client/api";
import { sound } from "@/client/audio";
import { primeSpeech, setVoiceOn } from "@/client/voice";
import { useSettings, setSettings } from "@/client/settings";
import { Stage, useStage } from "./Stage";
import { Game, type EndInfo } from "./Game";
import { End } from "./End";
import { CustomTopic, PartySetup, PartyHub, type PartyState } from "./Modes";
import { AccountSheet, BoardSheet, SettingsSheet, type Me } from "./Sheets";
import { Glyph } from "./parts";

type Screen =
  | { s: "title" }
  | { s: "game"; game: GameView; lastFall?: number | null; party?: PartyState }
  | { s: "end"; info: EndInfo; party?: PartyState }
  | { s: "custom" }
  | { s: "party-setup" }
  | { s: "party-hub"; party: PartyState };

type Daily = { day: string; attempt: { id: string; status: string; prize_aed: number; level: number } | null };

export function App() {
  return (
    <Stage>
      <Shell />
    </Stage>
  );
}

function untilGulfMidnight() {
  const now = new Date();
  const gulf = new Date(now.getTime() + 4 * 3600_000);
  const next = Date.UTC(gulf.getUTCFullYear(), gulf.getUTCMonth(), gulf.getUTCDate() + 1) - 4 * 3600_000;
  const m = Math.max(0, Math.round((next - now.getTime()) / 60000));
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

function Shell() {
  const stage = useStage();
  const settings = useSettings();
  const [screen, setScreen] = useState<Screen>({ s: "title" });
  const [sheet, setSheet] = useState<null | "account" | "board" | "settings">(null);
  const [boardScope, setBoardScope] = useState<"global" | "friends" | "daily">("daily");
  const [me, setMe] = useState<Me | null>(null);
  const [daily, setDaily] = useState<Daily | null>(null);
  const [invite, setInvite] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const lastGameId = useRef<string | undefined>(undefined);

  const refreshMe = useCallback(() => api.me().then(setMe).catch(() => {}), []);
  const refreshDaily = useCallback(() => api.daily().then(setDaily).catch(() => {}), []);

  useEffect(() => {
    refreshMe();
    refreshDaily();
    const inv = new URLSearchParams(location.search).get("invite");
    if (inv) {
      setInvite(inv.toUpperCase().slice(0, 8));
      history.replaceState(null, "", location.pathname);
    }
  }, [refreshMe, refreshDaily]);

  // settings -> engines
  useEffect(() => {
    sound.setMuted(!settings.sound);
    sound.setMusicOn(settings.music);
    setVoiceOn(settings.voice && settings.sound);
  }, [settings.sound, settings.music, settings.voice]);

  // audio needs a user gesture
  useEffect(() => {
    const unlock = () => {
      const first = !sound.ctx;
      sound.unlock();
      if (first) {
        primeSpeech();
        if (screenRef.current.s === "title") sound.setMusic("title");
      }
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);
  const screenRef = useRef(screen);
  screenRef.current = screen;

  // title camera + music
  useEffect(() => {
    if (screen.s !== "title" && screen.s !== "custom" && screen.s !== "party-setup" && screen.s !== "party-hub") return;
    const v = stage.vault();
    v?.setMode("title");
    v?.setStack(15, null);
    v?.setGhost(null);
    v?.setDim(0);
    v?.restoreLights();
    const place = () => {
      const desk = window.innerWidth >= 1024;
      v?.setFocus(desk ? 0.7 : 0.5, desk ? 0.52 : 0.36);
    };
    place();
    window.addEventListener("resize", place);
    if (sound.ctx) sound.setMusic("title");
    return () => window.removeEventListener("resize", place);
  }, [screen.s, stage, stage.ready]);

  const start = async (mode: "classic" | "daily") => {
    if (busy) return;
    setBusy(true);
    setErr(null);
    sound.unlock();
    try {
      const r = await api.start(mode, lastGameId.current);
      sound.whoosh(true);
      setScreen({ s: "game", game: r.game, lastFall: r.lastFall });
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };

  const onEnd = (info: EndInfo, party?: PartyState) => {
    lastGameId.current = info.game.id;
    let p = party;
    if (p) p = { ...p, results: { ...p.results, [info.game.id]: info }, turn: p.turn + 1 };
    setScreen({ s: "end", info, party: p });
    refreshMe();
    refreshDaily();
  };

  const home = () => {
    setScreen({ s: "title" });
    refreshDaily();
  };

  const rivals = (me?.friends ?? []).map((f) => ({ name: f.name, best: Number(f.best) }));

  return (
    <main className={`app app--${screen.s}`}>
      {screen.s === "title" && (
        <Title
          me={me}
          daily={daily}
          busy={busy}
          err={err}
          onClassic={() => start("classic")}
          onDaily={() => start("daily")}
          onCustom={() => setScreen({ s: "custom" })}
          onParty={() => setScreen({ s: "party-setup" })}
          onBoard={() => {
            setBoardScope("daily");
            setSheet("board");
          }}
          onAccount={() => setSheet("account")}
          onSettings={() => setSheet("settings")}
          invite={invite}
        />
      )}
      {screen.s === "game" && <Game key={screen.game.id} initial={screen.game} lastFall={screen.lastFall} rivals={screen.party ? [] : rivals} partyName={screen.game.playerName} onEnd={(i) => onEnd(i, screen.party)} onQuit={home} />}
      {screen.s === "end" && (
        <End
          info={screen.info}
          guest={!me?.player}
          playerName={me?.player?.name}
          day={daily?.day ?? ""}
          primaryLabel={screen.party ? "Back to the party" : screen.info.game.mode === "daily" ? "Play Classic" : "Play again"}
          onPrimary={() => (screen.party ? setScreen({ s: "party-hub", party: screen.party }) : screen.info.game.mode === "custom" ? setScreen({ s: "custom" }) : start("classic"))}
          onHome={home}
          onBoard={() => {
            setBoardScope(screen.info.game.mode === "daily" ? "daily" : "global");
            setSheet("board");
          }}
          onSave={() => setSheet("account")}
        />
      )}
      {screen.s === "custom" && <CustomTopic onBack={home} onStart={(g) => setScreen({ s: "game", game: g })} />}
      {screen.s === "party-setup" && <PartySetup onBack={home} onReady={(p) => setScreen({ s: "party-hub", party: p })} />}
      {screen.s === "party-hub" && <PartyHub party={screen.party} onHome={home} onNewParty={() => setScreen({ s: "party-setup" })} onPlay={(g) => setScreen({ s: "game", game: g, party: screen.party })} />}

      {sheet === "account" && (
        <AccountSheet
          me={me}
          invite={invite}
          onClose={() => setSheet(null)}
          onChanged={() => {
            refreshMe();
            refreshDaily();
          }}
        />
      )}
      {sheet === "board" && <BoardSheet initial={boardScope} onClose={() => setSheet(null)} />}
      {sheet === "settings" && <SettingsSheet onClose={() => setSheet(null)} />}

      {screen.s !== "game" && (
        <button className="icon-btn sound-fab" onClick={() => setSettings({ sound: !settings.sound })} aria-label={settings.sound ? "Mute" : "Unmute"}>
          <Glyph name={settings.sound ? "sound" : "mute"} />
        </button>
      )}
    </main>
  );
}

function Title({
  me,
  daily,
  busy,
  err,
  invite,
  onClassic,
  onDaily,
  onCustom,
  onParty,
  onBoard,
  onAccount,
  onSettings,
}: {
  me: Me | null;
  daily: Daily | null;
  busy: boolean;
  err: string | null;
  invite: string | null;
  onClassic: () => void;
  onDaily: () => void;
  onCustom: () => void;
  onParty: () => void;
  onBoard: () => void;
  onAccount: () => void;
  onSettings: () => void;
}) {
  const a = daily?.attempt;
  const dailyDone = a && a.status !== "active";
  const dailyNote = !daily ? "Same fifteen questions for everyone today. One attempt." : dailyDone ? `You banked AED ${Number(a.prize_aed).toLocaleString("en-US")} today. New vault in ${untilGulfMidnight()}.` : a ? `Your run is still open at question ${a.level}. Pick it up.` : "Same fifteen questions for everyone today. One attempt.";
  return (
    <div className="title">
      <div className="title__brand">
        <p className="wm-who">Who will be</p>
        <h1 className="wm-cc">
          <span>Ching</span> <span>Ching</span>
        </h1>
        <p className="wm-ar" lang="ar" dir="rtl">
          مَن سيصبح تشينغ تشينغ؟
        </p>
        <p className="title__pitch">Fifteen questions between you and a million dirhams. Your host is made of gold, remembers every mistake, and is not on your side. Probably.</p>
      </div>
      <nav className="title__modes" aria-label="Game modes">
        {invite && !me?.player && (
          <p className="invite-note">
            You were invited. <button className="btn-text" onClick={onAccount}>Create your vault</button> to become rivals.
          </p>
        )}
        <button className="btn-gold btn-xl" onClick={onClassic} disabled={busy}>
          <span>{busy ? "Opening the vault…" : "Enter the vault"}</span>
        </button>
        {err && (
          <p className="err" role="alert">
            {err}
          </p>
        )}
        <ul className="modes">
          <li>
            <button className="mode" onClick={onDaily} disabled={!!dailyDone || busy}>
              <span className="mode__n">Daily Vault</span>
              <span className="mode__d">{dailyNote}</span>
            </button>
          </li>
          <li>
            <button className="mode" onClick={onCustom}>
              <span className="mode__n">Custom vault</span>
              <span className="mode__d">Name any subject. We write and fact-check fifteen questions on it.</span>
            </button>
          </li>
          <li>
            <button className="mode" onClick={onParty}>
              <span className="mode__n">Party night</span>
              <span className="mode__d">Two to eight players on one phone. Biggest bank wins.</span>
            </button>
          </li>
        </ul>
      </nav>
      <footer className="title__foot">
        <button className="btn-text" onClick={onAccount}>
          {me?.player ? `${me.player.name}'s vault` : "Create your vault"}
        </button>
        <button className="btn-text" onClick={onBoard}>
          Leaderboard
        </button>
        <button className="icon-btn" onClick={onSettings} aria-label="Settings">
          <Glyph name="gear" />
        </button>
      </footer>
    </div>
  );
}
