# Project memory: Who Will Be Ching Ching

Reference notes so later sessions can pick up where this one stopped. No secrets in this file.

## Infra
- GitHub: `saxqb777/ching-ching-`, working branch `claude/ecstatic-lamport-swke4p` (Vercel production branch, so every push deploys to production).
- Vercel: team `saxqb777s-projects` (`team_yKuXQ8P3eoGrvRnTWMIqSiGo`), project `ching-ching` (`prj_69wubjz5JccL1NSpoQ4PmqWlRQJz`).
- Vercel env (server only): `ANTHROPIC_API_KEY`, `DATABASE_URL`, `SESSION_SECRET` (sensitive), `DAILY_CAP_USD=3`, `TOTAL_CAP_USD=50`. Optional later: `ELEVENLABS_API_KEY` (without it, voice falls back to the browser's speech).
- Neon: project `round-hill-15348215` (org `org-fragrant-rice-50839536`). Schema in `db/schema.sql`.

## Question bank
- 5,096 verified questions (72 rejected), 12 categories, difficulty 1 to 15.
- Pipeline: the strongest model writes the questions, fact-checks each one in a separate call, and a second independent check runs on the risky ones. Batch IDs are stored in the `gen_jobs` table.
- Bank build spend: $31.96 of the $50 total cap.

## Spend rules
- The total cap ($50) counts everything in `api_spend`.
- The daily cap ($3) counts only live gameplay purposes: host, friend, expert, custom_topic, custom_check, tts. See `src/lib/server/spend.ts`.
- Per-device and per-IP rate limits are in `aiGuard` (`src/lib/server/http.ts`).

## Models
- Configured in `MODELS` (`src/lib/server/ai.ts`).
- Host and friends: the fast tier, thinking off, effort low.
- Expert: the mid tier, effort low.
- Custom topics and fact-checks: the strongest tier.

## Code map
- Server: `src/lib/server/*` (game engine, host persona, memory, daily, custom, spend, session) and `src/app/api/*`.
- Client engines: `src/client/*`:
  - `vault.ts`: Three.js scene
  - `audio.ts`: WebAudio music and SFX
  - `voice.ts`: TTS with browser fallback
  - `fx.ts`: 2D overlay effects
  - `share.ts`: share card
  - `settings.ts`: player settings
- UI: `src/components/*` (App, Game, End, Modes, Sheets, Stage, parts). Styles in `src/app/globals.css`.

## Design decisions
- Palette:
  - Lapis `#0A1220`
  - Umber `#160F0A`
  - Bullion `#D9A93E`
  - Champagne `#F2DFA7`
  - Ivory `#EEE7D8`
  - Garnet `#B3322A`
  - Smoke `#8B8577`
- Fonts: Big Shoulders (display), Schibsted Grotesk (body), Reem Kufi (Arabic).
- Signature elements: chamfered gold-ingot answer plates with hallmark stamps, octagonal lifeline tokens, fuse timer, phone call shown as a transcript, lower-third subtitles.
- Avoided on purpose: purple gradients, glassmorphism, pill bubbles, emoji, gradient text, Inter/Roboto, numbered "01 /" labels.
- Host persona (DAHAB): dry, deadpan sarcasm and ambiguous trolling. Scripted lines are only a fallback when AI is unavailable or capped. Never says "final answer".
- Lifelines add clock time (phone +40s, expert +20s, audience +8s, 50:50 +3s, double +2s).

## User preferences
- Never tests locally: always ship to Vercel production and send the live URL.
- Short bullet answers; confirm before changes (except the "build all in one go" request for v1).
- Do not tell the user to rotate keys.
