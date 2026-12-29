# Engine — how it fits into the app

```
Browser (React)  ──/api/*──▶  Vercel function or Vite dev server  ──▶  Supabase
                                 backend/server.mjs                     • echo_*   (app: posts, workflow, members, settings)
                                 + backend/engine/routes.mjs            • engine_* (engine: scores, watchlists, news, learning)
                                                                           ▲
Engine worker (npm run worker) ── any always-on machine with the ─────────┘
                                   Anthropic credentials configured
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
| `learning-reads` | 1 min | Only while the schedule is paused (`X_FETCH_SCHEDULE_ACTIVE` is not `1`) and an Admin switched it on in Engine Insights: the reads learning needs, up to $2 a day, or $6 with new posts from starred accounts (`learning/lean.mjs`). Off by default. |
| `live-trends` | checks every 5 min, works hourly | Groups the last 24 hours of stored posts and news into topics (`trends.mjs`). No X reads. |
| `daily-plan` | once a day, from 03:00 UTC | One X search if an Admin allowed it, then post ideas for each account (`plan.mjs`). At most 3 tries. |
| `draft-replies` | 1 min | Write Claude suggestions for likely-viral and starred posts automatically. |

Only one worker runs at a time (lease in the database); its heartbeat is shown on the API Cost page.

## X budget
The engine's reads are capped per day (`dailyReadCap`, default 2,000 reads) and split by category
(starred 40 %, watchlist 30 %, re-checks 15 %, discovery 10 %, verification 5 %). Every engine read is
also added to the app's shared daily ledger, so the read plan's **$37.50/day** cap (7,500 reads, 4-Day Plan) holds across both.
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
Suggestions use only the official Anthropic SDK. Configure `ANTHROPIC_API_KEY`,
`ANTHROPIC_AUTH_TOKEN`, or an `ant auth login` profile on the API server and worker.
Requests write directly, including on Vercel; missing credentials return HTTP 400 with
"Add ANTHROPIC_API_KEY to the server's environment".

`claude-opus-5-5` drafts five candidates using structured JSON output and server-side fallback.
`claude-haiku-5-5` scores all five for accuracy, brand voice, specificity, freshness and risk,
then selects the best three in order with a one-line reason each. The judge has no model fallback;
if judging fails or its ranking is invalid, the first three drafts are kept with an explanatory reason.
Styles and reasons are stored alongside the suggestions (`ai_styles`, `ai_reasons`).
Both calls use low effort and a cached system prompt containing the rules and brand voice.
Post text, metadata and candidates stay in the user turn and are treated as untrusted data.

`aiDailyLimit` (150) counts API calls, so a normal set uses two calls. A new set needs room for both.
Refusals and failed calls count too; tokens are recorded whenever the API returns usage.
Cost estimates use Opus $4 input / $20 output and Haiku $0.10 input / $0.50 output per million tokens.
Cached input is counted separately and estimated at the same input rate; these are estimates,
not billing totals (fallback models, cache discounts and SDK transport retries can differ).
Sync exposes `{ provider: 'api', configured, model, judgeModel, usage }`, with no queue state.
Legacy stored provider/model settings are ignored.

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

A signal that training has seen fewer than 20 times keeps its starting weight, so it is not switched off by accident.
The news heat behind a post is stored with each prediction, because it fades within hours and training needs it later.

## Reply chance (`backend/engine/opportunity.mjs`)
A score from 0 to 100 for how likely our reply is to be seen: the views the post should still get, how many replies it
already has, how well it fits us, and what our own replies taught us. It makes no X or AI calls. `learnReplyEffects()`
runs with daily learning and after "Check now". It compares what each reply was expected to get with what it got after
24 hours, and measures whether replies to posts scored 65 or more did better. Test: `node scripts/opportunity-selftest.mjs`.

## Live trends (`backend/engine/trends.mjs`)
Reads what is already stored from X, other sites and the news. The AI groups it by meaning; the code does all the counting,
so "rising" is measured and never guessed. If the AI is missing or fails, posts are grouped by shared words. Replies, post
ideas, the agent and the Brain all get the trend a post belongs to. Shown on the Trends page.

## Learning from edits (`backend/engine/learning/edits.mjs`)
Compares each AI draft with what the team really sent. After 5 changed or sent-back drafts, daily learning writes short
lessons, and the code drops any lesson without two real examples. Every later draft follows them. An Admin can remove a
lesson in Engine Insights, and it stays away.

## Pictures (`backend/engine/ai/pictures.mjs`)
Before drafting, the AI looks at the pictures of a post (or the still of a video) once and stores one description.
At most `pictureDailyLimit` (200) a day. If the model or gateway refuses pictures, drafting goes on without them.

## Daily Recommendations (`backend/engine/plan.mjs`)
A page of its own. Up to three post ideas per account, built only on "Posts worth recreating" (below), in that account's persona, with the best hours to post. The AI writes up to four per account, and what fails the criteria is rejected. Accounts that are short then get one more try, with the reasons. So one page costs two AI calls to write and up to six cheap ones to check, in one to three minutes.
Every number the source does not contain is marked to check. Nothing is posted: an idea becomes a draft or goes to approval.
Switch it off with the `dailyPlan` setting.
- When to post (`timing.mjs`): every idea gets three hours, decided when it is written. The hours come from our own results, else from when posts in our field go viral, else as soon as possible. The idea with the oldest original gets its time first. Ideas of one account do not share a window, and none is planned after the original is too old (24 hours, or 48 when it is nearly a day old already).
- Why the original worked is the AI's reading of its words and format. Every number next to it comes from our tables.
- X search for the brief (`briefReads.mjs`): off until an Admin sets `briefReadsUsd` (0 to 10 dollars a day). The worker then makes one search before it writes the list. It never buys more than that amount, does not try again the same day after an error, and does nothing while the full schedule runs. The "New ideas" button never reads X. This limit is separate from "Learning from X", so both together can cost their sum.

## Rejection criteria (`backend/engine/criteria.mjs`, `ai/review.mjs`)
The engine and the team reject on the same list.
- About the post: too old, low impressions, not relevant to us, too risky for us. The engine counts the first two; people can choose all four. A rejected post is not used again for its two days. "Not relevant to us" on the daily page is about that account only.
- About our text: not original, not our voice, would not get reactions, sounds like AI, wrong or unsafe. The cheaper model scores each from 0 to 10, and under 6 is rejected. Copies, brand rules and length are checked by code.
- A daily idea that fails is not shown among the ideas. It is listed under "Rejected for this account" with the criterion and why.
- "Make our version" and "New one" show a weak text with its weak point named, because a person asked for it. A change someone typed is not scored.
- `POST /api/engine/plan/reject` rejects the post behind an idea and writes one from another post. When none is good enough, the place stays empty.
- When the check itself fails, ideas are shown without scores. Its AI calls count under `review`, not toward the daily limit.

## One suggestion at a time (`backend/engine/ai/revise.mjs`)

`POST /api/engine/revise` changes, replaces or rejects one reply or post idea. The others stay as they are. Each call uses one AI call of the daily limit. A suggestion without the address of the post it comes from is refused. A rejection must name a criterion. Requests, new drafts and rejections are kept in `engine_feedback`: rejections count from the next draft on, and the nightly lessons learn from all of it.

## References (`backend/engine/reference.mjs`)

The post behind a suggestion, read from our own tables and never from the AI or the browser. It is saved with our post when it is a draft, and stays with it in the Approval Queue and Post History.
- Went viral: labelled viral by the engine, 100,000 views when that is at least the usual for the account (or half its followers), or 10,000 views and 5 times the usual (or its followers).
- Rising: 1,000 views and 1.5 times the usual, or half the followers when we do not know the usual. Other sites do not tell views, so there it is 200 points (likes + 2 x comments).
- Compared with its size: a post on X with the usual views of its account or its followers, a post on another site with the posts we read there in the last 14 days ("top 2%", from 20 posts on; not "times the average", because most posts are read when they are new). Bluesky also tells the author's followers, for free.
- Everything else says "Not proven yet". News shows how many sources cover the story.
- Not covered: we do not notice when the original is deleted. An original older than 2 days gets a warning.

## Posts worth recreating (`backend/engine/criteria.mjs`, `finds.mjs`)

`GET /api/engine/finds` lists the posts and stories that pass every rule. It reads nothing from X, and only the fit (below) comes from the AI. Daily Recommendations build on this list only; when it is empty there are no ideas, and the worker looks again every hour.
- Fresh: 0-6 hours is best, 6-12 preferred, 12-24 accepted. 24-48 only while it speeds up, which takes two readings an hour apart and one from the last 6 hours. Older never.
- Proven: "Went viral" or "Rising" (see References) with at least 10 likes, no spam. Other sites: 200 points. News: 3 outlets or 5 posts on X.
- Kinds: small accounts (under 25,000 followers), founders, brands, news, and US politics when it is about crypto, AI or stocks. Founders and brands come from the X profile, so only posts fetched from now on have them.
- The X fetch keeps a post under 3,000 views when a small account beats its size: 500 views, 10 likes and half its followers, and it passes the spam and bot checks.
- The topics "Founder posts" and "US politics x crypto, AI, stocks" are fetched only when someone picks them. They are not part of "All", which would cost more.

## How it relates to us (`backend/engine/ai/fit.mjs`)

Every live trend and every post that passed the rules gets a fit from 0 to 10, one line on how it relates to us, the best account, and a kind: about our product, a topic of ours, just for fun, or not for us.
- Under 6 does not fit: it leaves the list and the daily ideas, and stays readable under "Not relevant to us" on the Trends page. Fun can score high without any link to the product.
- A higher fit moves a post up: at 10 its rank score is a third higher, at 6 it stays the same.
- Judged by the cheaper model, once, 8 at a time, and kept for 3 days. The worker does it after each hourly look for trends; the Update and "Check how they fit us" buttons and writing ideas do it too. Calls count under `fit`, not toward the daily limit.
- What the team rejects as "Not relevant to us" is shown to the AI for the next ones. Changing a persona starts all fits over.
- What has no fit yet (the AI did not answer) stays in the list without one.

## Style, formats and the content mix (`backend/engine/style.mjs`)

- Formats: one-liner, static picture, short video, quote post, trend hijack, founder post. A picture or video is a written concept plus a caption: someone makes it, and until pictures can go to X from here the post is saved as a draft and posted by hand. A quote post gets the link of the original at its end, and only posts on X can be quoted. A format that cannot work becomes a one-liner.
- The company account has its own character (`COMPANY_STYLE`) on top of its persona. The writer and the check both read it. The other accounts are not touched by it.
- Its mix, in shares of a hundred: weird humour 25, friendly argument 20, roasting ourselves 15, trending video 15, product in the background 15, strong opinion 5, the product 5. The last 40 daily ideas are counted (`mix:shown`), and the next list asks for the kinds it is most behind on.
- Religion and politics always give a warning to the person who approves, also when only the original is about them. Warnings do not reject anything.
- The check (`ai/review.mjs`) scores on a described scale: below 6 only for a problem that shows in the words. When its text changes, try it on a handful of good and bad drafts first, because a small change can reject everything.
- Fun material: Bluesky's own list of trends every 20 minutes (free, politics left out), each shown by its strongest post, and a Google News search for memes and viral videos. Each account gets up to five sources that suit it best before the rest is filled up.
- The three personas in the code are first drafts. A persona an Admin saved is never overwritten, so new drafts only show where nobody saved one.

## Two prediction methods (`backend/engine/learning/trees.mjs`)
Daily learning trains simple weights and, from 600 results with 60 viral ones, decision trees as well. The trees are used
only when they rank posts better on data neither has seen (by 0.01 or more). Engine Insights shows both marks.

## Tests
`npm test` runs every offline test on SQLite. With `TEST_PG_ADMIN_URL` (a local test server, never the real database) it
also runs them on Postgres. GitHub does both on every pull request and every push to main (`.github/workflows/tests.yml`).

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
3. Add Anthropic credentials to the API server environment for reply suggestions.
4. On an always-on machine: clone the repo, `npm install`, configure the same database and
   Anthropic credentials, then `npm run worker`.

## Always-on agent

See [AGENT.md](AGENT.md): event triggers, cheap triage, a deep pass with the engine tools above, Slack/Telegram alerts, and nightly grading, playbook and daily brief.
