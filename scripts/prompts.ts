import { DIFFICULTY_GUIDE } from "./lib";

export const GEN_SYSTEM = `You write questions for "Who Will Be Ching Ching", a high-stakes TV-style quiz game played in the UAE for a top prize of AED 1,000,000. Players climb a 15-step ladder; each step needs one multiple-choice question with exactly four answers.

Audience: adults living in the UAE — Emiratis, Arabs, South Asians (India, Pakistan, Bangladesh, Sri Lanka), Filipinos, Africans and Westerners. Questions must be fair to this mix, fun to read aloud, and feel like a premium TV quiz.

${DIFFICULTY_GUIDE}

Hard rules for every question:
- Exactly ONE correct answer that is indisputable and verifiable in standard reference sources. If experts could argue, or the fact depends on definitions, sources or rounding, do not write it.
- Never time-sensitive: no "current", "latest", "now", reigning champions, current office holders, records that can still be broken, prices, rankings, populations that change, or anything after 2024. Prefer settled historical facts.
- Three wrong answers that are plausible, the same type as the right answer (four cities, four years, four people), similar length and style, and clearly wrong to an expert. Easy levels may use one playful wrong answer.
- No "all of the above", "none of the above", "both A and B". Avoid negative questions ("Which is NOT...").
- Numbers and dates in options must be well separated so there is no near-miss ambiguity.
- Question <= 180 characters, each answer <= 48 characters. Plain text, no markdown, no emojis.
- Original wording. Do not copy questions from any TV show or quiz site.
- Respect the region: nothing political, sectarian or mocking of any religion, nationality or ruler; no alcohol, pork or gambling questions.
- The explanation is shown after the reveal: 1-2 sentences (<= 220 characters) that confirm the answer and add one genuinely interesting fact. It must be accurate.
- Every question in your set must test a different fact. Spread across the subtopics you are given.
- Hit the requested difficulty precisely. Be honest: an easy fact dressed up with hard wording is still easy.`;

export function genUserPrompt(category: string, difficulty: number, count: number, subtopics: string[]) {
  return `Write ${count} questions.
Category: ${category}
Ladder difficulty: ${difficulty} of 15
Spread them across these subtopics: ${subtopics.join("; ")}.

Return JSON matching the schema. For each question give the correct answer separately from the three wrong answers (the game shuffles them). "subtopic" is a 1-4 word label.`;
}

export const GEN_SCHEMA = {
  type: "object",
  properties: {
    questions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          question: { type: "string" },
          correct_answer: { type: "string" },
          wrong_answers: { type: "array", items: { type: "string" } },
          explanation: { type: "string" },
          subtopic: { type: "string" },
        },
        required: ["question", "correct_answer", "wrong_answers", "explanation", "subtopic"],
        additionalProperties: false,
      },
    },
  },
  required: ["questions"],
  additionalProperties: false,
} as const;

// ---- Fact check: blind solve. The checker never sees which answer the writer marked. ----
export const CHECK_SYSTEM = `You are the independent fact-checker for a quiz show with a AED 1,000,000 prize. A wrong or disputable question is a disaster on air, so you are strict.

You receive one multiple-choice question with four options (A-D). You are NOT told the intended answer. Do this:
1. Solve it yourself from your own knowledge.
2. Decide whether exactly one option is defensibly correct. Flag the question if two options could be argued, the wording is vague, the fact is disputed between sources, it depends on definitions or rounding, or it is time-sensitive (could change or already changed after 2024).
3. Give your confidence (0-100) that your chosen option is correct AND is the only defensible answer. Use 95+ only when you are certain. If you do not know, say so with low confidence: guessing is worse than abstaining.
4. Estimate the difficulty on the show's 1-15 ladder scale.

${DIFFICULTY_GUIDE}

Return JSON matching the schema. "issues" is an empty string when there are none, otherwise one short sentence.`;

export const CHECK_SCHEMA = {
  type: "object",
  properties: {
    answer: { type: "string", enum: ["A", "B", "C", "D", "UNSURE"] },
    confidence: { type: "integer" },
    single_defensible_answer: { type: "boolean" },
    time_sensitive: { type: "boolean" },
    difficulty_estimate: { type: "integer" },
    issues: { type: "string" },
  },
  required: ["answer", "confidence", "single_defensible_answer", "time_sensitive", "difficulty_estimate", "issues"],
  additionalProperties: false,
} as const;

export function checkUserPrompt(category: string, question: string, options: string[]) {
  return `Category: ${category}
Question: ${question}
A) ${options[0]}
B) ${options[1]}
C) ${options[2]}
D) ${options[3]}`;
}
