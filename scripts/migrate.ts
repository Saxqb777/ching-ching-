import { readFileSync } from "node:fs";
import { neon } from "@neondatabase/serverless";
const sql = neon(process.env.DATABASE_URL!);
const ddl = readFileSync("db/schema.sql", "utf8");
// split on semicolons at line ends (schema has no functions/procedures)
const stmts = ddl.split(/;\s*\n/).map((s) => s.replace(/^\s*--.*$/gm, "").trim()).filter(Boolean);
for (const s of stmts) await sql.query(s);
const t = await sql`SELECT table_name FROM information_schema.tables WHERE table_schema='public' ORDER BY 1`;
console.log("tables:", t.map((r) => r.table_name).join(", "));
