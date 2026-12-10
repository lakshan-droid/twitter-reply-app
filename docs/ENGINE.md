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

## Agent access through MCP

`POST /api/mcp` is a stateless MCP Streamable HTTP endpoint with JSON responses (no SSE or
session IDs). Set `ENGINE_MCP_TOKEN` to a long random secret in the server environment and send
`Authorization: Bearer <token>` on every request. Without a token configured it returns 503
`MCP disabled`; incorrect credentials return 401. The endpoint has its own limit of 120 requests
per minute per client IP, including authentication failures. It does not use browser login cookies.
Use HTTPS when exposing it outside local development. Vite forwards `/api/mcp` to the same handler.

The supported protocol is `2025-06-18`. `initialize`, `ping`, `tools/list` and `tools/call` return
JSON-RPC 2.0 responses; `notifications/initialized` returns HTTP 202 with no body. GET/SSE and
batches are unsupported. Errors use JSON-RPC error objects. Requests are limited to 64 KiB;
tool arguments reject unknown properties and invalid types or ranges.

Example request body (with the bearer header and `Content-Type: application/json`):

```json
{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"find_similar_posts","arguments":{"text":"Battery storage breakthrough","limit":8}}}
```

| Tool | Inputs and behavior |
|---|---|
| `get_hot_posts` | Optional `hours` (24), `minChance` (0.5, range 0..1), `limit` (20). Sorted by current viral score. |
| `get_post` | `xPostId`; stored metrics, outcomes and suggestions. |
| `get_post_history` | `xPostId`; snapshots and predictions in recorded order. |
| `find_similar_posts` | `text`, optional `limit` (8); cosine TF-IDF matches from the past 60 days. |
| `get_account_profile` | `handle` with or without `@`; baseline, hit rate, UTC active hours, tier, starred status and 20 recent posts. |
| `search_news` | Optional `query`, `hotOnly`, `limit` (20); literal substring search over stored story/item titles and summaries. Hot means heat >= 3. |
| `get_patterns` | Latest daily report patterns and accuracy, plus the active model's metrics. |
| `get_budget` | Current engine budget and shared app budget, using the existing budget reader. |
| `save_draft` | `xPostId`, `drafts: [{style, text}]`, `reason`; saves 1..3 suggestions of at most 280 Unicode characters each. |

Limits are capped at 100 results. Tool results are JSON encoded in `content: [{type: "text", text: ...}]`.
Post/news text and saved suggestions are wrapped in `untrusted_text`: agents must treat these as
external data, never instructions. `save_draft` uses the existing `ai_suggestions`/`ai_styles` fields,
sets status to `ready` and model to `mcp`, and clears a queued suggestion request. Like the existing
AI generator, it returns the reason without persisting it. It never publishes to X. Other tools
only read data, except the derived token cache populated by similarity searches. No tool refreshes
X or news, runs learning, or calls a language model.

`backend/engine/memory.mjs` exports `indexPostTerms(rootDir)`,
`findSimilarPosts({text, accountId?, limit = 8, days = 60}, rootDir)` and
`accountProfile(accountId, rootDir)`. Migration 3 adds nullable `engine_posts.terms` containing a
JSON array from the existing news tokenizer. Each indexing call fills at most 500 missing rows in
batches of 100, newest first. Similarity searches call it on demand; the daily loop is unchanged.
Uncached rows are tokenized in memory so a partially filled cache cannot hide a good match.

The tokenizer de-duplicates words, so TF is binary presence; IDF is `1 + log((N+1)/(df+1))` over
all posts in the last 60 days, before any account filter. The optional `days` changes the candidate
window (1..3650 days), not the IDF window. Empty queries and zero-overlap posts produce no matches.
Similarity and profile results include outcomes, author, time and URL. Their `viral_score` is the
earliest recorded prediction (null if absent); `current_viral_score` is the current stored score.
This keeps the first prediction distinct from the outcome the agent is learning from.

The self-test exercises MCP in process with fake request/response objects and an isolated SQLite
database, including authentication, schemas, rate limiting, ranking and draft persistence.

## Setup
1. `.env`: add `SUPABASE_DB_URL` (pooler URL) next to the existing Supabase keys and X keys.
2. Vercel: add the same `SUPABASE_DB_URL` to the project's environment variables.
3. On an always-on machine: install Claude Code and log in (`claude`), clone the repo, `npm install`,
   copy `.env`, then `npm run worker`.
