// Question-bank pipeline: generate (batch) -> import -> blind fact-check (batch) -> import.
// Usage: npx tsx scripts/bank.ts <gen-submit|gen-import|check-submit|check-import|status|poll> [batchId]
import { anthropic, sql, costUsd, totalSpend, normHash, shuffle, CATEGORIES, GEN_MODEL, CHECK_MODEL, SPEND_CAP_USD, type Usage } from "./lib";
import { GEN_SYSTEM, genUserPrompt, GEN_SCHEMA, CHECK_SYSTEM, CHECK_SCHEMA, checkUserPrompt } from "./prompts";

const cmd = process.argv[2];
const arg = process.argv[3];

const sys = (text: string) => [{ type: "text", text, cache_control: { type: "ephemeral", ttl: "1h" } }];

function countFor(level: number) {
  return level <= 10 ? 30 : 36;
}

async function genSubmit() {
  const spent = await totalSpend();
  const requests: any[] = [];
  CATEGORIES.forEach((cat, ci) => {
    for (let d = 1; d <= 15; d++) {
      // rotate 5 of the 10 subtopics per level for spread
      const subs = Array.from({ length: 5 }, (_, k) => cat.subtopics[(d * 3 + k * 2) % cat.subtopics.length]);
      requests.push({
        custom_id: `g-c${ci}-d${d}`,
        params: {
          model: GEN_MODEL,
          max_tokens: 32000,
          thinking: { type: "adaptive" },
          output_config: { effort: "medium", format: { type: "json_schema", schema: GEN_SCHEMA } },
          system: sys(GEN_SYSTEM),
          messages: [{ role: "user", content: genUserPrompt(cat.name, d, countFor(d), [...new Set(subs)]) }],
        },
      });
    }
  });
  const totalQ = CATEGORIES.length * (10 * 30 + 5 * 36);
  const est = totalQ * 420 * 10 / 1e6 + requests.length * 2000 * 2 / 1e6; // batch prices
  console.log(`requests=${requests.length} questions=${totalQ} est=$${est.toFixed(2)} spent=$${spent.toFixed(2)}`);
  if (spent + est > SPEND_CAP_USD) throw new Error("would exceed spend cap");
  const b = await anthropic.messages.batches.create({ requests } as any);
  await sql`INSERT INTO gen_jobs (kind, batch_id, model, request_count, est_cost_usd) VALUES ('generate', ${b.id}, ${GEN_MODEL}, ${requests.length}, ${est})`;
  console.log("submitted", b.id, b.processing_status);
}

const STOP = new Set("the a an of in on at to for by and or is was were which what who whose whom when where how did does do this that with from as its it his her their first".split(" "));
const words = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w && !STOP.has(w)));
function jaccard(a: Set<string>, b: Set<string>) {
  let i = 0;
  for (const w of a) if (b.has(w)) i++;
  return i / (a.size + b.size - i || 1);
}

async function genImport(batchId: string) {
  const existing = await sql`SELECT category, text FROM questions`;
  const seen = new Map<string, { w: Set<string>; ans: string }[]>();
  for (const r of existing as any[]) {
    const arr = seen.get(r.category) ?? [];
    arr.push({ w: words(r.text), ans: "" });
    seen.set(r.category, arr);
  }
  let inUsage: Usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  let ok = 0, bad = 0, dup = 0, failedReq = 0;
  const rows: any[] = [];
  for await (const res of await anthropic.messages.batches.results(batchId)) {
    const m = /^g-c(\d+)-d(\d+)$/.exec(res.custom_id)!;
    const cat = CATEGORIES[Number(m[1])].name;
    const diff = Number(m[2]);
    if (res.result.type !== "succeeded") { failedReq++; console.log("request failed", res.custom_id, res.result.type); continue; }
    const msg = res.result.message;
    const u = msg.usage as any;
    inUsage.input_tokens += u.input_tokens; inUsage.output_tokens += u.output_tokens;
    inUsage.cache_read_input_tokens! += u.cache_read_input_tokens ?? 0; inUsage.cache_creation_input_tokens! += u.cache_creation_input_tokens ?? 0;
    let qs: any[] = [];
    try {
      qs = JSON.parse((msg.content as any[]).filter((b) => b.type === "text").map((b) => b.text).join("")).questions;
    } catch { failedReq++; console.log("parse failed", res.custom_id, msg.stop_reason); continue; }
    for (const q of qs) {
      const wrong = Array.isArray(q.wrong_answers) ? q.wrong_answers.map((s: string) => String(s).trim()) : [];
      const correct = String(q.correct_answer ?? "").trim();
      const all = [correct, ...wrong];
      const uniq = new Set(all.map((s) => s.toLowerCase()));
      if (wrong.length !== 3 || uniq.size !== 4 || !q.question || q.question.length > 260 || all.some((s) => !s || s.length > 80) || !q.explanation) { bad++; continue; }
      const w = words(q.question);
      const arr = seen.get(cat) ?? [];
      if (arr.some((x) => jaccard(x.w, w) >= 0.7)) { dup++; continue; }
      arr.push({ w, ans: correct.toLowerCase() });
      seen.set(cat, arr);
      const opts = shuffle(all);
      rows.push({ text: q.question.trim(), options: opts, correct_index: opts.indexOf(correct), difficulty: diff, category: cat, subtopic: String(q.subtopic ?? "").slice(0, 60), explanation: String(q.explanation).trim(), hash: normHash(q.question), cid: res.custom_id });
      ok++;
    }
  }
  // bulk insert in chunks
  for (let i = 0; i < rows.length; i += 400) {
    const c = rows.slice(i, i + 400);
    await sql.query(
      `INSERT INTO questions (text, options, correct_index, difficulty, category, subtopic, explanation, norm_hash, gen_custom_id)
       SELECT * FROM UNNEST($1::text[], $2::jsonb[], $3::smallint[], $4::smallint[], $5::text[], $6::text[], $7::text[], $8::text[], $9::text[])
       ON CONFLICT (norm_hash) DO NOTHING`,
      [c.map((r) => r.text), c.map((r) => JSON.stringify(r.options)), c.map((r) => r.correct_index), c.map((r) => r.difficulty), c.map((r) => r.category), c.map((r) => r.subtopic), c.map((r) => r.explanation), c.map((r) => r.hash), c.map((r) => r.cid)],
    );
  }
  const cost = costUsd(GEN_MODEL, inUsage, true);
  await sql`INSERT INTO api_spend (purpose, model, is_batch, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, ref)
            VALUES ('generate', ${GEN_MODEL}, true, ${inUsage.input_tokens}, ${inUsage.output_tokens}, ${inUsage.cache_read_input_tokens}, ${inUsage.cache_creation_input_tokens}, ${cost}, ${batchId})`;
  await sql`UPDATE gen_jobs SET status='imported', imported_at=now(), succeeded=${ok} WHERE batch_id=${batchId}`;
  console.log(`imported ok=${ok} invalid=${bad} near-dup=${dup} failedRequests=${failedReq} cost=$${cost.toFixed(2)} usage=${JSON.stringify(inUsage)}`);
}

async function checkSubmit() {
  const spent = await totalSpend();
  const pending = (await sql`SELECT id, text, options, category FROM questions WHERE status='pending' AND check_confidence IS NULL ORDER BY id`) as any[];
  const perQ = (1600 * 0.2 + 120 * 10) / 1e6 + 0.0006; // cached input + output, with margin
  let n = pending.length;
  const room = SPEND_CAP_USD - spent - 0.5;
  if (n * perQ > room) n = Math.max(0, Math.floor(room / perQ));
  console.log(`pending=${pending.length} submitting=${n} est=$${(n * perQ).toFixed(2)} spent=$${spent.toFixed(2)}`);
  if (!n) return;
  const requests = pending.slice(0, n).map((q) => ({
    custom_id: `q${q.id}`,
    params: {
      model: CHECK_MODEL,
      max_tokens: 8000,
      thinking: { type: "adaptive" },
      output_config: { effort: "medium", format: { type: "json_schema", schema: CHECK_SCHEMA } },
      system: sys(CHECK_SYSTEM),
      messages: [{ role: "user", content: checkUserPrompt(q.category, q.text, q.options) }],
    },
  }));
  const b = await anthropic.messages.batches.create({ requests } as any);
  await sql`INSERT INTO gen_jobs (kind, batch_id, model, request_count, est_cost_usd) VALUES ('factcheck', ${b.id}, ${CHECK_MODEL}, ${requests.length}, ${n * perQ})`;
  console.log("submitted", b.id);
}

async function checkImport(batchId: string) {
  const u: Usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const updates: any[] = [];
  let failed = 0;
  for await (const res of await anthropic.messages.batches.results(batchId)) {
    const id = Number(res.custom_id.slice(1));
    if (res.result.type !== "succeeded") { failed++; continue; }
    const msg = res.result.message;
    const mu = msg.usage as any;
    u.input_tokens += mu.input_tokens; u.output_tokens += mu.output_tokens;
    u.cache_read_input_tokens! += mu.cache_read_input_tokens ?? 0; u.cache_creation_input_tokens! += mu.cache_creation_input_tokens ?? 0;
    try {
      const v = JSON.parse((msg.content as any[]).filter((b) => b.type === "text").map((b) => b.text).join(""));
      updates.push({ id, ans: "ABCD".indexOf(v.answer), conf: Math.max(0, Math.min(100, v.confidence | 0)), single: !!v.single_defensible_answer, ts: !!v.time_sensitive, diff: Math.max(1, Math.min(15, v.difficulty_estimate | 0)), issues: String(v.issues ?? "").slice(0, 400) });
    } catch { failed++; }
  }
  for (let i = 0; i < updates.length; i += 500) {
    const c = updates.slice(i, i + 500);
    await sql.query(
      `UPDATE questions q SET check_answer_index = d.ans, check_confidence = d.conf, check_difficulty = d.diff, check_issues = d.issues, checked_at = now(),
         check_reason = CASE WHEN d.ans <> q.correct_index THEN 'answer_mismatch' WHEN d.conf < 90 THEN 'low_confidence' WHEN NOT d.single THEN 'ambiguous' WHEN d.ts THEN 'time_sensitive' ELSE NULL END,
         status = CASE WHEN d.ans = q.correct_index AND d.conf >= 90 AND d.single AND NOT d.ts THEN 'verified' ELSE 'rejected' END
       FROM UNNEST($1::int[], $2::smallint[], $3::smallint[], $4::bool[], $5::bool[], $6::smallint[], $7::text[]) AS d(id, ans, conf, single, ts, diff, issues)
       WHERE q.id = d.id`,
      [c.map((x) => x.id), c.map((x) => x.ans), c.map((x) => x.conf), c.map((x) => x.single), c.map((x) => x.ts), c.map((x) => x.diff), c.map((x) => x.issues)],
    );
  }
  const cost = costUsd(CHECK_MODEL, u, true);
  await sql`INSERT INTO api_spend (purpose, model, is_batch, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, ref)
            VALUES ('factcheck', ${CHECK_MODEL}, true, ${u.input_tokens}, ${u.output_tokens}, ${u.cache_read_input_tokens}, ${u.cache_creation_input_tokens}, ${cost}, ${batchId})`;
  await sql`UPDATE gen_jobs SET status='imported', imported_at=now(), succeeded=${updates.length}, errored=${failed} WHERE batch_id=${batchId}`;
  console.log(`checked=${updates.length} failed=${failed} cost=$${cost.toFixed(2)} usage=${JSON.stringify(u)}`);
}

async function status() {
  const jobs = (await sql`SELECT kind, batch_id, status, request_count, est_cost_usd FROM gen_jobs ORDER BY id`) as any[];
  for (const j of jobs) {
    let live = "";
    if (j.status === "submitted") {
      const b = await anthropic.messages.batches.retrieve(j.batch_id);
      live = `${b.processing_status} ${JSON.stringify(b.request_counts)}`;
    }
    console.log(j.kind, j.batch_id, j.status, j.request_count, live);
  }
  const q = await sql`SELECT status, count(*)::int n FROM questions GROUP BY status`;
  console.log("questions:", JSON.stringify(q));
  const r = await sql`SELECT check_reason, count(*)::int n FROM questions WHERE status='rejected' GROUP BY 1`;
  console.log("rejections:", JSON.stringify(r));
  console.log("spend $", (await totalSpend()).toFixed(2));
}

// Poll until the given batch ends; prints one line per change.
async function poll(batchId: string) {
  let last = "";
  for (;;) {
    const b = await anthropic.messages.batches.retrieve(batchId);
    const line = `${b.processing_status} ${JSON.stringify(b.request_counts)}`;
    if (line !== last) { console.log(new Date().toISOString().slice(11, 19), line); last = line; }
    if (b.processing_status === "ended") return;
    await new Promise((r) => setTimeout(r, 20000));
  }
}

if (cmd === "gen-submit") await genSubmit();
else if (cmd === "gen-import") await genImport(arg);
else if (cmd === "check-submit") await checkSubmit();
else if (cmd === "check-import") await checkImport(arg);
else if (cmd === "status") await status();
else if (cmd === "poll") await poll(arg);
else console.log("unknown command");
