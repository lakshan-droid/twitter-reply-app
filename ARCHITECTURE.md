# Signal — Backend Architecture & Office Setup Guide

> The engine (viral prediction, watchlists & stars, news signals, daily learning, Claude reply
> suggestions) is described in [docs/ENGINE.md](docs/ENGINE.md).

## 1. Recommended Stack
- **Frontend**: React + TypeScript + Vite (already built in `src/`).
- **Backend API**: FastAPI (Python) or Node/Express + TypeScript.
- **Database**: PostgreSQL (`backend/schema.sql`).
- **Background Workers**: Cron / BullMQ / Celery for X Keyword Search, Watchlist polling, and 1h/24h reply check-ins.

## 2. Keys & Accounts to Set Up Tomorrow
1. **X Developer Portal (Pay-Per-Use)**:
   - Create a Project & App, enable **OAuth 2.0** (with `tweet.read`, `tweet.write`, `users.read`, `offline.access`).
   - Copy `X_API_BEARER_TOKEN`, `X_OAUTH_CLIENT_ID`, and `X_OAUTH_CLIENT_SECRET` into `.env`.
   - Authorize the official `@company_official` account once via `/api/auth/x/connect` (stored encrypted in `x_accounts`).
2. **Google Cloud Console (Google Login)**:
   - Create OAuth 2.0 Client ID (Web application).
   - Add `http://localhost:5174` as Authorized JavaScript Origin and your backend callback URL.
   - Copy `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` into `.env`.
3. **AI Provider (Claude or Grok)**:
   - Add `ANTHROPIC_API_KEY` or `XAI_API_KEY` for topic tagging, spam filtering, and generating 3 brand-voice suggestions.

## 3. Core Backend Endpoints to Implement
- **Auth**: `POST /api/auth/login`, `POST /api/auth/google`, `POST /api/auth/2fa/verify`, `POST /api/auth/logout` (HTTP-only secure cookies).
- **Feed & Claims**: `GET /api/posts`, `POST /api/posts/:id/claim` (15m lock), `POST /api/posts/:id/release`.
- **Drafts & Mandatory Approval**:
  - `POST /api/posts/:id/drafts` (Member submits draft).
  - `POST /api/drafts/:id/approve` (Server verifies `approver_id != author_id`, checks daily/hourly cap, min delay, duplicate text, and `pause_all_posting === false`, then posts via X API or triggers X hand-off).
  - `POST /api/drafts/:id/reject` (Returns post to `Claimed` with reason).
- **Watchlist, Cost & Admin**: `GET/POST/DELETE /api/watchlist`, `GET /api/usage`, `PATCH /api/admin/settings`, `GET /api/audit-logs`.

## 4. X API Cost Control Rules
- Deduplicate every `x_post_id` in `viral_posts` before fetching details.
- Keyword Search queries include `min_faves:` / `min_retweets:` filters and `start_time` (last 24h) to keep reads minimal (`$0.005/read`).
- Pause collectors automatically when `api_usage_daily` reaches 90% of `monthly_budget_usd`.
