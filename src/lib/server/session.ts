import "server-only";
import { cookies } from "next/headers";
import { createHmac, randomUUID, scryptSync, randomBytes, timingSafeEqual } from "node:crypto";
import { q } from "./db";

const SECRET = () => process.env.SESSION_SECRET || "dev-secret-change-me";
const YEAR = 60 * 60 * 24 * 365;

function sign(v: string) {
  return createHmac("sha256", SECRET()).update(v).digest("base64url").slice(0, 32);
}
function pack(v: string) {
  return `${v}.${sign(v)}`;
}
function unpack(c?: string): string | null {
  if (!c) return null;
  const i = c.lastIndexOf(".");
  if (i < 1) return null;
  const v = c.slice(0, i);
  const s = c.slice(i + 1);
  const good = sign(v);
  if (s.length !== good.length || !timingSafeEqual(Buffer.from(s), Buffer.from(good))) return null;
  return v;
}

const cookieOpts = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: YEAR };

/** Anonymous device id, created on first call. */
export async function deviceId(): Promise<string> {
  const jar = await cookies();
  const v = unpack(jar.get("cc_dev")?.value);
  if (v) return v;
  const id = randomUUID();
  jar.set("cc_dev", pack(id), cookieOpts);
  return id;
}

export type Player = { id: string; name: string; code: string; email: string | null; phone: string | null };

export async function currentPlayer(): Promise<Player | null> {
  const jar = await cookies();
  const id = unpack(jar.get("cc_sid")?.value);
  if (!id) return null;
  const rows = await q<Player>`SELECT id, name, code, email, phone FROM players WHERE id = ${id}`;
  return rows[0] ?? null;
}

export async function setPlayerCookie(id: string) {
  const jar = await cookies();
  jar.set("cc_sid", pack(id), cookieOpts);
}

export async function clearPlayerCookie() {
  const jar = await cookies();
  jar.delete("cc_sid");
}

export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const h = scryptSync(pin, salt, 32);
  return `${salt.toString("base64url")}:${h.toString("base64url")}`;
}

export function checkPin(pin: string, stored: string | null): boolean {
  if (!stored) return false;
  const [s, h] = stored.split(":");
  const calc = scryptSync(pin, Buffer.from(s, "base64url"), 32);
  const want = Buffer.from(h, "base64url");
  return calc.length === want.length && timingSafeEqual(calc, want);
}

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function newVaultCode(): string {
  let s = "";
  const b = randomBytes(5);
  for (let i = 0; i < 5; i++) s += CODE_ALPHABET[b[i] % CODE_ALPHABET.length];
  return s;
}

export async function clientIp(): Promise<string> {
  const { headers } = await import("next/headers");
  const h = await headers();
  return (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "unknown";
}
