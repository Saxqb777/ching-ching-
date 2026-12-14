-- Who Will Be Ching Ching — database schema
-- Phase 1 tables are created now. Later-phase tables are created now too
-- (empty) so the schema is stable; they get used in Phases 3-4.

-- ============ QUESTION BANK ============
CREATE TABLE IF NOT EXISTS questions (
  id                 SERIAL PRIMARY KEY,
  text               TEXT NOT NULL,
  options            JSONB NOT NULL,              -- ["A text","B text","C text","D text"]
  correct_index      SMALLINT NOT NULL CHECK (correct_index BETWEEN 0 AND 3),
  difficulty         SMALLINT NOT NULL CHECK (difficulty BETWEEN 1 AND 15), -- generator's ladder step
  category           TEXT NOT NULL,
  subtopic           TEXT,
  explanation        TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'pending', -- pending | verified | rejected
  source             TEXT NOT NULL DEFAULT 'bank',    -- bank | custom
  norm_hash          TEXT UNIQUE,                     -- dedupe key (normalized text)
  gen_custom_id      TEXT,
  check_answer_index SMALLINT,
  check_confidence   SMALLINT,
  check_difficulty   SMALLINT,
  check_issues       TEXT,
  check_reason       TEXT,
  -- global learning (Phase 4): real-world stats + recalibrated difficulty
  times_shown        INT NOT NULL DEFAULT 0,
  times_correct      INT NOT NULL DEFAULT 0,
  calibrated_difficulty REAL,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  checked_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS questions_pick_idx ON questions (status, difficulty, category);

-- ============ GENERATION JOBS + SPEND ============
CREATE TABLE IF NOT EXISTS gen_jobs (
  id            SERIAL PRIMARY KEY,
  kind          TEXT NOT NULL,          -- generate | factcheck | pilot
  batch_id      TEXT UNIQUE,
  model         TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'submitted', -- submitted | ended | imported | canceled
  request_count INT NOT NULL DEFAULT 0,
  succeeded     INT,
  errored       INT,
  est_cost_usd  NUMERIC(10,4),
  note          TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  imported_at   TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS api_spend (
  id             BIGSERIAL PRIMARY KEY,
  ts             TIMESTAMPTZ NOT NULL DEFAULT now(),
  purpose        TEXT NOT NULL,     -- generate | factcheck | pilot | host | friend | expert | custom_topic
  model          TEXT NOT NULL,
  is_batch       BOOLEAN NOT NULL DEFAULT false,
  input_tokens   INT NOT NULL DEFAULT 0,
  output_tokens  INT NOT NULL DEFAULT 0,
  cache_read_tokens  INT NOT NULL DEFAULT 0,
  cache_write_tokens INT NOT NULL DEFAULT 0,
  cost_usd       NUMERIC(12,6) NOT NULL,
  ref            TEXT,               -- batch id / game id
  player_id      UUID
);
CREATE INDEX IF NOT EXISTS api_spend_ts_idx ON api_spend (ts);

-- ============ GAMES ============
CREATE TABLE IF NOT EXISTS games (
  id            UUID PRIMARY KEY,
  player_id     UUID,
  mode          TEXT NOT NULL DEFAULT 'classic', -- classic | daily | custom | party
  status        TEXT NOT NULL DEFAULT 'active',  -- active | won | lost | walked | timeout
  level         SMALLINT NOT NULL DEFAULT 1,     -- current ladder step (1..15)
  question_id   INT,                             -- current question
  asked_at      TIMESTAMPTZ,                     -- when current question was served
  used_ids      INT[] NOT NULL DEFAULT '{}',
  lifelines     JSONB NOT NULL DEFAULT '{}',     -- lifeline -> used(bool)
  q_state       JSONB NOT NULL DEFAULT '{}',     -- per-question state: removed options, double dip, frozen timer
  prize_aed     INT NOT NULL DEFAULT 0,
  daily_date    DATE,
  party_id      UUID,
  started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS games_player_idx ON games (player_id, started_at DESC);

CREATE TABLE IF NOT EXISTS game_answers (
  id            BIGSERIAL PRIMARY KEY,
  game_id       UUID NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  level         SMALLINT NOT NULL,
  question_id   INT NOT NULL,
  chosen_index  SMALLINT,               -- null = walked / timeout
  correct       BOOLEAN,
  time_ms       INT,
  lifelines_used TEXT[] NOT NULL DEFAULT '{}',
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_answers_q_idx ON game_answers (question_id);

-- ============ PHASE 4: PLAYERS, MEMORY, SOCIAL ============
CREATE TABLE IF NOT EXISTS players (
  id            UUID PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT UNIQUE,
  phone         TEXT UNIQUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at  TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS player_memory (
  player_id     UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  category_stats JSONB NOT NULL DEFAULT '{}',  -- category -> {shown, correct}
  lifeline_stats JSONB NOT NULL DEFAULT '{}',
  avg_answer_ms  INT,
  best_prize_aed INT NOT NULL DEFAULT 0,
  biggest_fails  JSONB NOT NULL DEFAULT '[]',  -- [{prize_lost, category, question, date}]
  funny_moments  JSONB NOT NULL DEFAULT '[]',
  skill_rating   REAL NOT NULL DEFAULT 1000,   -- adaptive difficulty
  summary        TEXT,                         -- short text fed into host prompt
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS friendships (
  player_id     UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  friend_id     UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, friend_id)
);

CREATE TABLE IF NOT EXISTS daily_challenges (
  day           DATE PRIMARY KEY,
  question_ids  INT[] NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS host_line_stats (
  id            BIGSERIAL PRIMARY KEY,
  style         TEXT NOT NULL,          -- e.g. tease | dramatic | mind_game | hype
  moment        TEXT NOT NULL,          -- e.g. reveal_correct | reveal_wrong | final_answer
  line          TEXT NOT NULL,
  game_id       UUID,
  kept_playing  BOOLEAN,
  replayed      BOOLEAN,
  shared        BOOLEAN,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket        TEXT PRIMARY KEY,        -- e.g. ip:1.2.3.4:host:2026-12-14
  count         INT NOT NULL DEFAULT 0,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============ additions (v2) ============
ALTER TABLE games ADD COLUMN IF NOT EXISTS device_id TEXT;
ALTER TABLE games ADD COLUMN IF NOT EXISTS q_plan INT[];
ALTER TABLE games ADD COLUMN IF NOT EXISTS topic TEXT;
ALTER TABLE games ADD COLUMN IF NOT EXISTS party_name TEXT;
ALTER TABLE games ADD COLUMN IF NOT EXISTS total_ms INT NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN IF NOT EXISTS last_line TEXT;
CREATE INDEX IF NOT EXISTS games_daily_idx ON games (daily_date, prize_aed DESC) WHERE mode = 'daily';
CREATE INDEX IF NOT EXISTS games_device_idx ON games (device_id);
ALTER TABLE players ADD COLUMN IF NOT EXISTS pin_hash TEXT;
ALTER TABLE players ADD COLUMN IF NOT EXISTS code TEXT UNIQUE;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS topic TEXT;
ALTER TABLE game_answers ADD COLUMN IF NOT EXISTS hesitation JSONB;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS check2_answer_index SMALLINT;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS check2_confidence SMALLINT;
ALTER TABLE questions ADD COLUMN IF NOT EXISTS check2_issues TEXT;
