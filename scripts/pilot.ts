import { anthropic, logSpend, shuffle, CATEGORIES, GEN_MODEL, CHECK_MODEL, totalSpend } from "./lib";
import { GEN_SYSTEM, genUserPrompt, GEN_SCHEMA, CHECK_SYSTEM, CHECK_SCHEMA, checkUserPrompt } from "./prompts";

const cat = CATEGORIES[Number(process.argv[3] ?? 0)];
const diff = Number(process.argv[2] ?? 9);
const t0 = Date.now();
const gen = await anthropic.messages.create({
  model: GEN_MODEL, max_tokens: 16000,
  thinking: { type: "adaptive" },
  output_config: { effort: "medium", format: { type: "json_schema", schema: GEN_SCHEMA } },
  system: GEN_SYSTEM,
  messages: [{ role: "user", content: genUserPrompt(cat.name, diff, 12, cat.subtopics.slice(0, 5)) }],
} as any);
const gc = await logSpend("pilot", GEN_MODEL, gen.usage as any, false, "pilot-gen");
const text = (gen.content as any[]).filter(b => b.type === "text").map(b => b.text).join("");
const qs = JSON.parse(text).questions;
console.log(`GEN ${Date.now()-t0}ms stop=${gen.stop_reason} in=${gen.usage.input_tokens} out=${gen.usage.output_tokens} cost=$${gc.toFixed(4)} n=${qs.length}`);

for (const effort of ["medium"] as const) {
  const res = await Promise.all(qs.map(async (q: any) => {
    const opts = shuffle([q.correct_answer, ...q.wrong_answers]);
    const correct = "ABCD"[opts.indexOf(q.correct_answer)];
    const r = await anthropic.messages.create({
      model: CHECK_MODEL, max_tokens: 8000,
      thinking: { type: "adaptive" },
      output_config: { effort, format: { type: "json_schema", schema: CHECK_SCHEMA } },
      system: CHECK_SYSTEM,
      messages: [{ role: "user", content: checkUserPrompt(cat.name, q.question, opts) }],
    } as any);
    const c = await logSpend("pilot", CHECK_MODEL, r.usage as any, false, "pilot-check-" + effort);
    const v = JSON.parse((r.content as any[]).filter(b => b.type === "text").map(b => b.text).join(""));
    return { q, correct, v, out: r.usage.output_tokens, inp: r.usage.input_tokens, c };
  }));
  const outAvg = res.reduce((s, r) => s + r.out, 0) / res.length;
  const inAvg = res.reduce((s, r) => s + r.inp, 0) / res.length;
  const cost = res.reduce((s, r) => s + r.c, 0);
  console.log(`\nCHECK effort=${effort}: avg in=${inAvg.toFixed(0)} avg out=${outAvg.toFixed(0)} cost=$${cost.toFixed(4)}`);
  for (const r of res) {
    const pass = r.v.answer === r.correct && r.v.confidence >= 90 && r.v.single_defensible_answer && !r.v.time_sensitive;
    console.log(`${pass ? "PASS" : "DROP"} gen=${diff} est=${r.v.difficulty_estimate} conf=${r.v.confidence} ${r.v.answer}/${r.correct} out=${r.out} | ${r.q.question} -> ${r.q.correct_answer}${r.v.issues ? " | ISSUE: " + r.v.issues : ""}`);
  }
}
console.log("\nexample explanation:", qs[0].explanation);
console.log("total spend so far $", (await totalSpend()).toFixed(4));
