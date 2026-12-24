CREATE TABLE account (
  id INT PRIMARY KEY CHECK (id = 1),
  starting_balance DOUBLE PRECISION NOT NULL,
  cash DOUBLE PRECISION NOT NULL,
  peak_equity DOUBLE PRECISION NOT NULL,
  max_drawdown DOUBLE PRECISION NOT NULL DEFAULT 0,
  run_number INT NOT NULL DEFAULT 1,
  run_started_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO account (id, starting_balance, cash, peak_equity) VALUES (1, 10000, 10000, 10000);

CREATE TABLE settings (
  id INT PRIMARY KEY CHECK (id = 1),
  config JSONB NOT NULL DEFAULT '{}',
  kill_switch BOOLEAN NOT NULL DEFAULT false,
  gate_approved_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO settings (id) VALUES (1);

CREATE TABLE scans (
  id UUID PRIMARY KEY,
  trigger TEXT NOT NULL,
  started_at TIMESTAMPTZ NOT NULL,
  finished_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'running',
  opened INT NOT NULL DEFAULT 0,
  closed INT NOT NULL DEFAULT 0,
  warnings JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX scans_started ON scans (started_at DESC);

CREATE TABLE positions (
  id UUID PRIMARY KEY,
  symbol TEXT NOT NULL,
  side TEXT NOT NULL CHECK (side IN ('long','short')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  qty DOUBLE PRECISION NOT NULL CHECK (qty >= 0),
  initial_qty DOUBLE PRECISION NOT NULL CHECK (initial_qty > 0),
  entry_price DOUBLE PRECISION NOT NULL CHECK (entry_price > 0),
  mark_price DOUBLE PRECISION NOT NULL,
  stop_price DOUBLE PRECISION NOT NULL,
  initial_stop DOUBLE PRECISION NOT NULL,
  tp1_price DOUBLE PRECISION NOT NULL,
  tp2_price DOUBLE PRECISION NOT NULL,
  best_price DOUBLE PRECISION NOT NULL,
  atr15m DOUBLE PRECISION NOT NULL,
  leverage DOUBLE PRECISION NOT NULL,
  margin DOUBLE PRECISION NOT NULL CHECK (margin >= 0),
  initial_margin DOUBLE PRECISION NOT NULL,
  risk_usd DOUBLE PRECISION NOT NULL,
  gross_pnl DOUBLE PRECISION NOT NULL DEFAULT 0,
  fees_paid DOUBLE PRECISION NOT NULL DEFAULT 0,
  funding_paid DOUBLE PRECISION NOT NULL DEFAULT 0,
  partial_taken BOOLEAN NOT NULL DEFAULT false,
  conviction DOUBLE PRECISION NOT NULL,
  regime TEXT NOT NULL,
  votes JSONB NOT NULL,
  funding_rate DOUBLE PRECISION NOT NULL DEFAULT 0,
  next_funding_at TIMESTAMPTZ,
  opened_at TIMESTAMPTZ NOT NULL,
  last_checked_at TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX positions_one_open_per_symbol ON positions (symbol) WHERE status = 'open';

CREATE TABLE executions (
  id UUID PRIMARY KEY,
  position_id UUID NOT NULL REFERENCES positions (id),
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('open','partial','close')),
  price DOUBLE PRECISION NOT NULL,
  qty DOUBLE PRECISION NOT NULL,
  fee DOUBLE PRECISION NOT NULL,
  net_pnl DOUBLE PRECISION NOT NULL,
  reason TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL,
  UNIQUE (position_id, kind)
);
CREATE INDEX executions_at ON executions (at DESC);

CREATE TABLE trades (
  id UUID PRIMARY KEY,
  position_id UUID NOT NULL UNIQUE REFERENCES positions (id),
  symbol TEXT NOT NULL,
  side TEXT NOT NULL,
  entry_price DOUBLE PRECISION NOT NULL,
  exit_price DOUBLE PRECISION NOT NULL,
  qty DOUBLE PRECISION NOT NULL,
  leverage DOUBLE PRECISION NOT NULL,
  gross_pnl DOUBLE PRECISION NOT NULL,
  fees DOUBLE PRECISION NOT NULL,
  funding DOUBLE PRECISION NOT NULL,
  net_pnl DOUBLE PRECISION NOT NULL,
  r_multiple DOUBLE PRECISION NOT NULL,
  reason TEXT NOT NULL,
  opened_at TIMESTAMPTZ NOT NULL,
  closed_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX trades_closed ON trades (closed_at DESC);

CREATE TABLE signal_log (
  id BIGSERIAL PRIMARY KEY,
  scan_id UUID NOT NULL,
  symbol TEXT NOT NULL,
  direction TEXT NOT NULL,
  conviction DOUBLE PRECISION NOT NULL,
  stage INT NOT NULL,
  outcome TEXT NOT NULL,
  reason TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL
);
CREATE INDEX signal_log_at ON signal_log (at DESC);
CREATE INDEX signal_log_scan ON signal_log (scan_id);

CREATE TABLE symbol_snapshots (
  symbol TEXT PRIMARY KEY,
  data JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE agent_decisions (
  id BIGSERIAL PRIMARY KEY,
  agent TEXT NOT NULL,
  symbol TEXT NOT NULL,
  direction INT NOT NULL,
  confidence DOUBLE PRECISION NOT NULL,
  price DOUBLE PRECISION NOT NULL,
  stop_pct DOUBLE PRECISION NOT NULL,
  is_veto BOOLEAN NOT NULL DEFAULT false,
  decided_at TIMESTAMPTZ NOT NULL,
  due_at TIMESTAMPTZ NOT NULL,
  move_pct DOUBLE PRECISION,
  correct BOOLEAN,
  expired BOOLEAN NOT NULL DEFAULT false
);
CREATE INDEX agent_decisions_due ON agent_decisions (due_at) WHERE move_pct IS NULL AND NOT expired;
CREATE INDEX agent_decisions_agent ON agent_decisions (agent, decided_at DESC);

CREATE TABLE agent_trade_r (
  agent TEXT NOT NULL,
  trade_id UUID NOT NULL REFERENCES trades (id),
  r DOUBLE PRECISION NOT NULL,
  PRIMARY KEY (agent, trade_id)
);

CREATE TABLE equity_history (
  at TIMESTAMPTZ PRIMARY KEY,
  equity DOUBLE PRECISION NOT NULL,
  cash DOUBLE PRECISION NOT NULL
);

CREATE TABLE daily_state (
  day TEXT PRIMARY KEY,
  start_equity DOUBLE PRECISION NOT NULL,
  halted BOOLEAN NOT NULL DEFAULT false,
  reported BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE lessons (
  id BIGSERIAL PRIMARY KEY,
  trade_id UUID NOT NULL UNIQUE REFERENCES trades (id),
  pattern TEXT NOT NULL,
  lesson TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX lessons_pattern ON lessons (pattern);

CREATE TABLE backtests (
  id UUID PRIMARY KEY,
  symbol TEXT NOT NULL,
  days INT NOT NULL,
  result JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE confirmations (
  token_hash TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  payload JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE webhook_outbox (
  id UUID PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE,
  event TEXT NOT NULL,
  payload JSONB NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at TIMESTAMPTZ,
  last_error TEXT
);
