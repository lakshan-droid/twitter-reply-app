-- PostgreSQL Schema for Signal (Viral Post Reply Dashboard)

CREATE TYPE user_role AS ENUM ('Member', 'Approver', 'Admin');
CREATE TYPE post_status AS ENUM ('New', 'Claimed', 'Pending approval', 'Approved', 'Verifying', 'Replied');
CREATE TYPE reply_lane AS ENUM ('API', 'X hand-off', 'Manual');

CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  role_title TEXT NOT NULL,
  role user_role NOT NULL DEFAULT 'Member',
  department TEXT NOT NULL,
  password_hash TEXT, -- nullable for Google-only accounts
  google_sub TEXT UNIQUE,
  totp_secret_encrypted TEXT,
  two_factor_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);


-- Encrypted OAuth tokens for official company X accounts (never sent to browser)
CREATE TABLE x_accounts (
  id SERIAL PRIMARY KEY,
  handle TEXT UNIQUE NOT NULL,
  department TEXT NOT NULL,
  oauth_access_token_encrypted TEXT NOT NULL,
  oauth_refresh_token_encrypted TEXT,
  token_expires_at TIMESTAMPTZ,
  daily_cap INT NOT NULL DEFAULT 20,
  hourly_cap INT NOT NULL DEFAULT 4,
  browser_profile TEXT,
  token_healthy BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE x_account_permissions (
  user_id INT REFERENCES users(id) ON DELETE CASCADE,
  x_account_id INT REFERENCES x_accounts(id) ON DELETE CASCADE,
  PRIMARY KEY (user_id, x_account_id)
);

CREATE TABLE watchlist_accounts (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  handle TEXT UNIQUE NOT NULL,
  x_user_id TEXT,
  category TEXT NOT NULL, -- 'Big Tech & Founders', 'Crypto Leaders', 'AI Researchers'
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  last_checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE viral_posts (
  id SERIAL PRIMARY KEY,
  x_post_id TEXT UNIQUE NOT NULL, -- prevents re-fetching already cached posts
  author_name TEXT NOT NULL,
  author_handle TEXT NOT NULL,
  text TEXT NOT NULL,
  tweet_url TEXT NOT NULL,
  source TEXT NOT NULL, -- 'Keyword Search' | 'Watchlist'
  categories TEXT[] NOT NULL DEFAULT '{}',
  likes INT NOT NULL DEFAULT 0,
  reposts INT NOT NULL DEFAULT 0,
  replies INT NOT NULL DEFAULT 0,
  views INT NOT NULL DEFAULT 0,
  viral_score INT NOT NULL DEFAULT 0,
  velocity_per_min INT NOT NULL DEFAULT 0,
  ai_why TEXT,
  ai_suggestions JSONB NOT NULL DEFAULT '[]',
  eligible_for_api BOOLEAN NOT NULL DEFAULT FALSE,
  status post_status NOT NULL DEFAULT 'New',
  claimed_by_user_id INT REFERENCES users(id),
  claim_expires_at TIMESTAMPTZ,
  posted_at TIMESTAMPTZ NOT NULL,
  discovered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE reply_drafts (
  id SERIAL PRIMARY KEY,
  viral_post_id INT NOT NULL REFERENCES viral_posts(id) ON DELETE CASCADE,
  x_account_id INT NOT NULL REFERENCES x_accounts(id),
  author_user_id INT NOT NULL REFERENCES users(id),
  approver_user_id INT REFERENCES users(id),
  comment_type TEXT NOT NULL DEFAULT 'Technical Insight',
  draft_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'Pending approval', -- 'Pending approval' | 'Approved' | 'Rejected' | 'Posted'
  rejection_reason TEXT,
  lane reply_lane,
  published_x_post_id TEXT,
  published_url TEXT,
  checkin_1h JSONB,
  checkin_24h JSONB,
  approved_at TIMESTAMPTZ,
  posted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT no_self_approval CHECK (approver_user_id IS NULL OR approver_user_id <> author_user_id)
);

-- Append-only security & activity audit log
CREATE TABLE audit_logs (
  id BIGSERIAL PRIMARY KEY,
  user_id INT REFERENCES users(id),
  actor_name TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  x_account_handle TEXT,
  ip_address INET,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE api_usage_daily (
  usage_date DATE PRIMARY KEY DEFAULT CURRENT_DATE,
  post_reads INT NOT NULL DEFAULT 0,
  owned_reads INT NOT NULL DEFAULT 0,
  user_reads INT NOT NULL DEFAULT 0,
  replies_posted INT NOT NULL DEFAULT 0,
  link_replies_posted INT NOT NULL DEFAULT 0,
  estimated_cost_usd NUMERIC(10, 4) NOT NULL DEFAULT 0
);

CREATE TABLE admin_settings (
  id INT PRIMARY KEY DEFAULT 1,
  brand_voice TEXT NOT NULL,
  llm_provider TEXT NOT NULL DEFAULT 'Claude 3.7 Sonnet',
  daily_post_limit INT NOT NULL DEFAULT 20,
  hourly_post_limit INT NOT NULL DEFAULT 4,
  min_delay_minutes INT NOT NULL DEFAULT 10,
  monthly_budget_usd NUMERIC(10, 2) NOT NULL DEFAULT 400.00,
  pause_all_posting BOOLEAN NOT NULL DEFAULT FALSE,
  require_approval BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE category_thresholds (
  category TEXT PRIMARY KEY,
  min_likes INT NOT NULL,
  min_views INT NOT NULL,
  min_velocity INT NOT NULL
);
