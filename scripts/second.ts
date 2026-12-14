// Second, independent blind fact-check with a different (stronger) model.
// Usage: tsx scripts/second.ts pilot N | submit | import <batch>
import { anthropic, sql, costUsd, totalSpend, SPEND_CAP_USD, type Usage } from "./lib";
import { CHECK_SYSTEM, CHECK_SCHEMA, checkUserPrompt } from "./prompts";
const M = "claude-fable-5-2";
const RESERVE = 10; // keep for live gameplay
const params = (q: any) => ({
  model: M, max_tokens: 8000,
  output_config: { effort: "low", format: { type: "json_schema", schema: CHECK_SCHEMA } },
  system: [{ type: "text", text: CHECK_SYSTEM, cache_control: { type: "ephemeral", ttl: "1h" } }],
  messages: [{ role: "user", content: checkUserPrompt(q.category, q.text, q.options) }],
});
const cmd = process.argv[2];
if (cmd === "pilot") {
  const n = Number(process.argv[3] ?? 10);
  const qs = await sql`SELECT id, text, options, category, correct_index, difficulty FROM questions WHERE status='verified' AND difficulty >= 10 ORDER BY random() LIMIT ${n}` as any[];
  let tot = 0, out = 0;
  const res = await Promise.all(qs.map(async (q) => {
    const r = await anthropic.messages.create(params(q) as any);
    const c = costUsd(M, r.usage as any, false); tot += c; out += r.usage.output_tokens;
    await sql`INSERT INTO api_spend (purpose, model, is_batch, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, ref) VALUES ('pilot', ${M}, false, ${r.usage.input_tokens}, ${r.usage.output_tokens}, ${r.usage.cache_read_input_tokens ?? 0}, ${r.usage.cache_creation_input_tokens ?? 0}, ${c}, 'pilot-check2')`;
    const v = JSON.parse((r.content as any[]).filter((b) => b.type === "text").map((b) => b.text).join(""));
    return { q, v, u: r.usage };
  }));
  for (const { q, v, u } of res) console.log("ABCD"[q.correct_index] === v.answer && v.confidence >= 85 ? "AGREE" : "DISAGREE", v.answer, "ABCD"[q.correct_index], v.confidence, `out=${u.output_tokens} cr=${u.cache_read_input_tokens}`, "|", q.text, v.issues ? "| " + v.issues : "");
  console.log(`pilot cost $${tot.toFixed(4)} avg out ${(out / n).toFixed(0)}; batch est for 5107 ≈ $${((tot / n) * 0.5 * 5107).toFixed(2)}; spent $${(await totalSpend()).toFixed(2)}`);
} else if (cmd === "submit") {
  const spent = await totalSpend();
  const per = Number(process.argv[3] ?? 0.003);
  const qs = await sql`SELECT id, text, options, category FROM questions WHERE status='verified' AND source='bank' AND check2_confidence IS NULL ORDER BY id` as any[];
  let n = qs.length;
  const room = SPEND_CAP_USD - RESERVE - spent;
  if (n * per > room) n = Math.max(0, Math.floor(room / per));
  console.log(`eligible=${qs.length} submitting=${n} est=$${(n * per).toFixed(2)} spent=$${spent.toFixed(2)}`);
  if (!n) process.exit(0);
  const b = await anthropic.messages.batches.create({ requests: qs.slice(0, n).map((q) => ({ custom_id: `c2-${q.id}`, params: params(q) })) } as any);
  await sql`INSERT INTO gen_jobs (kind, batch_id, model, request_count, est_cost_usd) VALUES ('factcheck2', ${b.id}, ${M}, ${n}, ${n * per})`;
  console.log("submitted", b.id);
} else if (cmd === "import") {
  const id = process.argv[3];
  const u: Usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };
  const rows: any[] = [];
  for await (const res of await anthropic.messages.batches.results(id)) {
    if (res.result.type !== "succeeded") continue;
    const m = res.result.message; const mu = m.usage as any;
    u.input_tokens += mu.input_tokens; u.output_tokens += mu.output_tokens; u.cache_read_input_tokens! += mu.cache_read_input_tokens ?? 0; u.cache_creation_input_tokens! += mu.cache_creation_input_tokens ?? 0;
    try { const v = JSON.parse((m.content as any[]).filter((b) => b.type === "text").map((b) => b.text).join("")); rows.push({ id: Number(res.custom_id.slice(3)), a: "ABCD".indexOf(v.answer), c: v.confidence | 0, s: !!v.single_defensible_answer && !v.time_sensitive, i: String(v.issues ?? "").slice(0, 400) }); } catch {}
  }
  for (let i = 0; i < rows.length; i += 500) {
    const c = rows.slice(i, i + 500);
    await sql.query(`UPDATE questions q SET check2_answer_index = d.a, check2_confidence = d.c, check2_issues = d.i,
        status = CASE WHEN d.a = q.correct_index AND d.c >= 85 AND d.s THEN q.status ELSE 'rejected' END,
        check_reason = CASE WHEN d.a = q.correct_index AND d.c >= 85 AND d.s THEN q.check_reason ELSE 'second_check' END
      FROM UNNEST($1::int[], $2::smallint[], $3::smallint[], $4::bool[], $5::text[]) AS d(id, a, c, s, i) WHERE q.id = d.id`,
      [c.map((x) => x.id), c.map((x) => x.a), c.map((x) => x.c), c.map((x) => x.s), c.map((x) => x.i)]);
  }
  const cost = costUsd(M, u, true);
  await sql`INSERT INTO api_spend (purpose, model, is_batch, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, ref) VALUES ('factcheck2', ${M}, true, ${u.input_tokens}, ${u.output_tokens}, ${u.cache_read_input_tokens}, ${u.cache_creation_input_tokens}, ${cost}, ${id})`;
  await sql`UPDATE gen_jobs SET status='imported', imported_at=now(), succeeded=${rows.length} WHERE batch_id=${id}`;
  console.log(`imported ${rows.length} cost $${cost.toFixed(2)}`);
}
