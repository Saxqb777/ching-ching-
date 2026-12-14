"use client";
import { useEffect, useState, type ReactNode } from "react";
import { api } from "@/client/api";
import { setSettings, useSettings, type Quality } from "@/client/settings";
import { Glyph } from "./parts";
import { useStage } from "./Stage";

const fmt = (n: number) => Number(n ?? 0).toLocaleString("en-US");

export type Me = { player: { name: string; code: string } | null; memory?: { best_prize_aed: number } | null; friends?: { name: string; code: string; best: number }[]; games?: number };

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="sheet-wrap" onClick={onClose}>
      <aside className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <header className="sheet__head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <Glyph name="close" />
          </button>
        </header>
        <div className="sheet__body">{children}</div>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------- account
export function AccountSheet({ me, invite, onClose, onChanged }: { me: Me | null; invite: string | null; onClose: () => void; onChanged: () => void }) {
  const [tab, setTab] = useState<"new" | "login">(invite ? "new" : "new");
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [pin, setPin] = useState("");
  const [code, setCode] = useState(invite ?? "");
  const [friendCode, setFriendCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      await fn();
      if (ok) setMsg(ok);
      onChanged();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  };

  if (me?.player) {
    const link = typeof location !== "undefined" ? `${location.origin}/?invite=${me.player.code}` : "";
    return (
      <Sheet title="Your vault" onClose={onClose}>
        <p className="acct__hello">Signed in as {me.player.name}</p>
        <div className="vault-code">
          <span className="field__l">Your vault code</span>
          <span className="vault-code__v">{me.player.code}</span>
          <button
            className="btn-line btn-sm"
            onClick={() => {
              navigator.clipboard?.writeText(link).then(() => setMsg("Invite link copied."));
            }}
          >
            <span>Copy invite link</span>
          </button>
        </div>
        <dl className="acct__stats">
          <div>
            <dt>Best bank</dt>
            <dd>AED {fmt(me.memory?.best_prize_aed ?? 0)}</dd>
          </div>
          <div>
            <dt>Runs</dt>
            <dd>{me.games ?? 0}</dd>
          </div>
        </dl>
        <h3 className="sheet__h3">Rivals</h3>
        {me.friends?.length ? (
          <ol className="board board--small">
            {me.friends.map((f) => (
              <li key={f.code}>
                <span className="board__name">{f.name}</span>
                <span className="board__v">AED {fmt(f.best)}</span>
              </li>
            ))}
          </ol>
        ) : (
          <p className="sheet__note">No rivals yet. Send your invite link, or add a friend&rsquo;s vault code below. Dahab will tell you when you pass them.</p>
        )}
        <form
          className="inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const r = await api.addFriend(friendCode);
              setFriendCode("");
              setMsg(`${r.friend.name} is now your rival.`);
            });
          }}
        >
          <label className="field__l" htmlFor="fc">
            Add a rival by vault code
          </label>
          <div className="inline-form__row">
            <input id="fc" value={friendCode} onChange={(e) => setFriendCode(e.target.value.toUpperCase())} maxLength={8} placeholder="e.g. K7Q2M" autoComplete="off" />
            <button className="btn-line btn-sm" disabled={busy || friendCode.length < 4}>
              <span>Add</span>
            </button>
          </div>
        </form>
        {msg && <p className="ok">{msg}</p>}
        {err && <p className="err">{err}</p>}
        <button className="btn-text sheet__out" onClick={() => run(() => api.logout())}>
          Sign out
        </button>
      </Sheet>
    );
  }

  return (
    <Sheet title={tab === "new" ? "Create your vault" : "Open your vault"} onClose={onClose}>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "new"} className={tab === "new" ? "is-on" : ""} onClick={() => setTab("new")}>
          New vault
        </button>
        <button role="tab" aria-selected={tab === "login"} className={tab === "login" ? "is-on" : ""} onClick={() => setTab("login")}>
          I have one
        </button>
      </div>
      <p className="sheet__note">{tab === "new" ? "A vault keeps your best bank on the leaderboard, lets you add rivals, and lets Dahab remember you. Your games on this device come with you." : "Use the email or phone and PIN you signed up with."}</p>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          run(() => (tab === "new" ? api.signup({ name, contact, pin, invite: code || undefined }) : api.login({ contact, pin })));
        }}
      >
        {tab === "new" && (
          <div className="field">
            <label className="field__l" htmlFor="nm">
              Name on the leaderboard
            </label>
            <input id="nm" value={name} onChange={(e) => setName(e.target.value)} maxLength={24} autoComplete="nickname" required />
          </div>
        )}
        <div className="field">
          <label className="field__l" htmlFor="ct">
            Email or phone
          </label>
          <input id="ct" value={contact} onChange={(e) => setContact(e.target.value)} autoComplete="email" inputMode="email" required />
        </div>
        <div className="field">
          <label className="field__l" htmlFor="pn">
            4-digit PIN
          </label>
          <input id="pn" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" autoComplete={tab === "new" ? "new-password" : "current-password"} type="password" required />
        </div>
        {tab === "new" && (
          <div className="field">
            <label className="field__l" htmlFor="iv">
              Invite code (optional)
            </label>
            <input id="iv" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={8} autoComplete="off" />
          </div>
        )}
        {err && <p className="err">{err}</p>}
        <button className="btn-gold" disabled={busy}>
          <span>{tab === "new" ? "Create my vault" : "Open my vault"}</span>
        </button>
      </form>
    </Sheet>
  );
}

// ---------------------------------------------------------------- leaderboard
export function BoardSheet({ onClose, initial = "daily" }: { onClose: () => void; initial?: "global" | "friends" | "daily" }) {
  const [scope, setScope] = useState<"global" | "friends" | "daily">(initial);
  const [rows, setRows] = useState<{ name: string; prize: number; me?: boolean; level?: number }[] | null>(null);
  const [needs, setNeeds] = useState(false);
  useEffect(() => {
    setRows(null);
    api
      .board(scope)
      .then((r) => {
        setRows(r.rows);
        setNeeds(!!r.needsAccount);
      })
      .catch(() => setRows([]));
  }, [scope]);
  const tabs: [typeof scope, string][] = [
    ["daily", "Today"],
    ["friends", "Rivals"],
    ["global", "All time"],
  ];
  return (
    <Sheet title="Leaderboard" onClose={onClose}>
      <div className="tabs" role="tablist">
        {tabs.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={scope === k} className={scope === k ? "is-on" : ""} onClick={() => setScope(k)}>
            {l}
          </button>
        ))}
      </div>
      {rows === null ? (
        <p className="sheet__note">Counting the gold…</p>
      ) : needs ? (
        <p className="sheet__note">Create a vault to see how you stack up against your rivals.</p>
      ) : rows.length === 0 ? (
        <p className="sheet__note">{scope === "daily" ? "Nobody has finished today's Daily Vault yet. The top spot is empty." : "No banks yet. Be the first name on the wall."}</p>
      ) : (
        <ol className="board">
          {rows.map((r, i) => (
            <li key={i} className={r.me ? "is-me" : ""}>
              <span className="board__n">{i + 1}</span>
              <span className="board__name">{r.name}</span>
              <span className="board__v">AED {fmt(r.prize)}</span>
            </li>
          ))}
        </ol>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------- settings
export function SettingsSheet({ onClose }: { onClose: () => void }) {
  const s = useSettings();
  const stage = useStage();
  const q: [Quality, string][] = [
    ["auto", "Auto"],
    ["high", "High"],
    ["medium", "Medium"],
    ["low", "Low"],
    ["lite", "Lite"],
  ];
  const Toggle = ({ k, label, hint }: { k: "sound" | "music" | "voice"; label: string; hint: string }) => (
    <label className="toggle">
      <span>
        <span className="toggle__l">{label}</span>
        <span className="toggle__h">{hint}</span>
      </span>
      <input type="checkbox" checked={s[k]} onChange={(e) => setSettings({ [k]: e.target.checked })} />
      <span className="toggle__sw" aria-hidden="true" />
    </label>
  );
  return (
    <Sheet title="Settings" onClose={onClose}>
      <Toggle k="sound" label="Sound" hint="Everything you hear" />
      <Toggle k="music" label="Music" hint="The tension score" />
      <Toggle k="voice" label="Voices" hint="Dahab, your friends and the expert speak aloud" />
      <h3 className="sheet__h3">Graphics</h3>
      <div className="seg" role="radiogroup" aria-label="Graphics quality">
        {q.map(([k, l]) => (
          <button key={k} role="radio" aria-checked={s.quality === k} className={s.quality === k ? "is-on" : ""} onClick={() => setSettings({ quality: k })}>
            {l}
          </button>
        ))}
      </div>
      <p className="sheet__note">
        {s.quality === "lite" ? "Lite skips the 3D vault. Easiest on battery." : s.quality === "auto" ? `Auto picked ${stage.tier} for this device and steps down if frames drop.` : "Fixed quality."}
      </p>
    </Sheet>
  );
}
