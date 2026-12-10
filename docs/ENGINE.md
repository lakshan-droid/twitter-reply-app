# Engine — how it fits into the app

```
Browser (React)  ──/api/*──▶  Vercel function or Vite dev server  ──▶  Supabase
                                 backend/server.mjs                     • echo_*   (app: posts, workflow, members, settings)
                                 + backend/engine/routes.mjs            • engine_* (engine: scores, watchlists, news, learning)
                                                                           ▲
Engine worker (npm run worker) ── any always-on machine with the ─────────┘
                                   Claude CLI logged in (not Vercel)
```

The app keeps its own posts and team workflow (claims, drafts, approvals) exactly as before. The engine
adds, per post, an **overlay** the browser merges in every 15 s (`GET /api/engine/sync`): viral chance
and reasons, the real outcome after 24 h, Claude's reply suggestions, starred/watchlist info and fresh
numbers — plus new posts the engine found that the feed should show.

## Database
`backend/engine/db.mjs` is one async interface over two drivers:
- **Supabase Postgres** when `SUPABASE_DB_URL` is set (use the *pooler* connection string,
  port 6543, from Supabase → Project Settings → Database). Tables are created automatically on
  first use (`engine_*`, versioned in `engine_migrations`).
- **Local SQLite** (`backend/data/engine.db`, Node's built-in `node:sqlite`) otherwise.

## Worker jobs (`backend/worker.mjs`)
| Job | Every | What |
|---|---|---|
| `watch-accounts` | 30 s | Starred accounts every 2 min, top watchlist accounts 5 min, the rest 15 min, discovered hourly. One search covers ~20 accounts and asks only for posts since the last check. |
| `news-sources` | 1 min | Fed, SEC, White House, AI labs, Hacker News, news sites, Google News searches, watched pages (free). |
| `news-xcheck` | 10 min | One small X search per hot story (discovery budget). |
| `recheck-early` | 1 min | Fresh numbers at 5/15/30/60/120 min for starred and promising posts. |
| `rescore-recent` | 10 min | Re-score recent posts with the latest model, topic heat and news. |
| `collect-outcomes` | 30 min | Final numbers ~24 h later. |
| `daily-learning` | daily | Label outcomes, grade predictions, baselines, re-tier accounts, compare patterns, retrain, report. |
| `suggestion-queue` | 5 s | Write Claude suggestions people asked for on a server without the CLI (Vercel). |
| `draft-replies` | 1 min | Write Claude suggestions for likely-viral and starred posts automatically. |

Only one worker runs at a time (lease in the database); its heartbeat is shown on the API Cost page.

## X budget
The engine's reads are capped per day (`dailyReadCap`, default 2,000 reads) and split by category
(starred 40 %, watchlist 30 %, re-checks 15 %, discovery 10 %, verification 5 %). Every engine read is
also added to the app's shared daily ledger, so the app's **$100/day** cap holds across both.
While the worker runs, the app's own fetch skips the watchlist part (the worker covers it) and only
runs its topic searches. The app's feed rule (3K+ views) does not hide posts the engine tracks.

All engine searches and lookups go through `engine/xgateway.mjs`; `xApi.mjs` keeps the low-level X
calls. Searches store a separate `xcursor:<key>` in `engine_state`, suppress identical key/query
requests for 60 seconds, and retry an expired `since_id` once without that cursor. Pagination keeps
the original lower bound. The gateway can inject search/lookup functions for offline tests.

The app's All-topic fetch packs the 23 complete topic term groups into five OR queries, each at
most 512 characters including filters. Keyword requests together ask for at most 300 posts per
fetch (`X_FETCH_MAX_READS` overrides this). Each query has its own SHA-256-keyed cursor in Supabase
`sync_cursors.keywordCursors`, with a process-memory fallback. The old shared keyword cursor is
only a fallback for custom queries. Results are deduplicated by X id before entering app state;
`meta.duplicatesInFetch` reports overlap, while billed read counts and the raw archive retain every
returned read. Different queries can still overlap; X charges for that overlap before we can filter it.

Migration 3 adds `engine_reads.duplicates` and `engine_posts.raw`. Every gateway read counts returned
ids already in `engine_posts` before storage. The budget exposes `duplicatesToday`, `wastedUsd`, and
per-category duplicates; the API Cost card shows the total. Intentional metric rechecks also count
as known-post reads. App fetches record engine statistics without charging the shared ledger twice.
Mapped posts carry a non-enumerable `raw` field; storage reads it directly and saves the latest
`{ tweet, user, media, fetchedAt }` JSON (media when available), including on later reads.

Hand-off verification runs at most once a minute, only for openings recorded within 30 minutes.
The client derives the opening time from the existing hand-off audit event id; un-timestamped
legacy hand-offs are not polled. Server verification keeps a cursor per normalized connected
username and starts two minutes before the oldest pending opening when no cursor exists. Recent
replies are cached so other pending hand-offs can use them without paying again. `readCount` is the
number actually returned by X, zero for a cached check. If the engine DB is unavailable, verification
falls back to process memory (not shared across Vercel instances).

Postgres authentication failures (`28P01`, password authentication failures, or `ECIRCUITBREAKER`)
pause connection attempts for three minutes per connection target. Requests fail with HTTP 503,
code `ENGINE_DB_AUTH`, and `Check SUPABASE_DB_URL`; connection URLs are never logged.

## Claude reply suggestions (`backend/engine/ai/replies.mjs`)
Provider `cli` (default): the local Claude Code CLI (`claude -p`, JSON-schema output, no tools, no MCP,
no saved session), using whoever is logged in to `claude` on the worker's machine. On Vercel the CLI is
not available, so a click on "New suggestions" is queued and the worker writes them within seconds.
Provider `api`: Anthropic API with `ANTHROPIC_API_KEY` (`claude-opus-5-5`). Daily cap `aiDailyLimit` (150).

## Learning (`backend/engine/learning/`)
Features → logistic regression (hand-tuned starting model until 150 labelled examples / 15 viral),
retrained daily and kept only if its ranking accuracy (AUC) is no more than 0.005 below the current
model on the newest 20% of examples. All snapshots of a post stay on the same side of that split.

Account baselines use average log engagement, pulled toward accounts of a similar follower size
(or the global average when that tier is sparse). This makes a small account history less noisy.
Outcome comparisons leave the post itself out of both its baseline and its prior. Spike detection
compares engagement speed with the account's usual speed at that age, falling back to the global
profile. It helps spot a breakout even when the raw numbers are small.

The snapshot-based Hawkes forecast estimates final reshares, remaining growth, and whether sharing
is sustaining itself. It uses repost and quote increments at interval midpoints, a fixed average
resharer audience of 400, and a 20-times cap for supercritical forecasts. These are estimates, not
observed reach. Each training look uses only snapshots available at that age; its account priors
and velocity profiles come from before that historical day.

Every candidate is compared with and without the spike and Hawkes signals on the same newest-data
split before it can be used. Engine Insights shows both ranking accuracy and the share of viral
posts caught within 30 minutes. These comparisons use uncalibrated candidate scores. When the
validation slice has at least 10 viral examples, isotonic calibration fitted only on that slice
adjusts probabilities; the final model trained on all examples keeps that calibration. Calibration
is not independent validation, and the signal comparison does not guarantee an improvement.

Patterns are compared day over day by topic, hook, format, hour and account size. See Engine Insights
in the app. Run `node scripts/engine-selftest.mjs` for unit checks and an isolated, offline simulation.

## Setup
1. `.env`: add `SUPABASE_DB_URL` (pooler URL) next to the existing Supabase keys and X keys.
2. Vercel: add the same `SUPABASE_DB_URL` to the project's environment variables.
3. On an always-on machine: install Claude Code and log in (`claude`), clone the repo, `npm install`,
   copy `.env`, then `npm run worker`.
