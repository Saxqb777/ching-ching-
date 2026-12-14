import "server-only";
import { GameError } from "./game";

export function parseContact(raw: string): { email: string | null; phone: string | null } {
  const s = String(raw ?? "").trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return { email: s.toLowerCase(), phone: null };
  const digits = s.replace(/[^\d+]/g, "");
  if (/^\+?\d{7,15}$/.test(digits)) return { email: null, phone: digits.startsWith("+") ? digits : digits.startsWith("0") ? "+971" + digits.slice(1) : "+" + digits };
  throw new GameError("Enter an email or a phone number");
}

