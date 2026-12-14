import "server-only";
import { neon } from "@neondatabase/serverless";

let _sql: ReturnType<typeof neon> | null = null;

/** Tagged-template SQL client (HTTP, works in serverless). */
export function db() {
  if (!_sql) _sql = neon(process.env.DATABASE_URL!);
  return _sql;
}

type Row = Record<string, any>;

export async function q<T extends Row = Row>(strings: TemplateStringsArray, ...vals: unknown[]): Promise<T[]> {
  return (await db()(strings, ...vals)) as T[];
}

export async function qRaw<T extends Row = Row>(text: string, params: unknown[] = []): Promise<T[]> {
  return (await db().query(text, params)) as T[];
}
