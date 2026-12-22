# Always-on agent

The agent runs inside the worker (`npm run worker`). It reacts to events instead of polling on a timer,
uses a cheap model to triage and an expensive model only for the posts worth it, and learns every night.
It never posts to X: it only stores priorities, reasons and reply drafts for the team to approve.

```
worker jobs
  agent-events  (30 s)  detectEvents()   → engine_agent_events (status 'new')
  agent-run     (20 s)  runAgentCycle()  → triage → deep pass with engine tools → engine_agent_runs, post fields, alert
  agent-nightly (10 m)  runNightly()     → once per UTC day after 02:00: grade, new playbook, daily brief
```

## Files

| File | Owner | What |
|---|---|---|
| `backend/engine/agent/notify.mjs` | shared (done) | `sendAlert({title,text,url})` → Slack (`SLACK_WEBHOOK_URL`) and/or Telegram (`TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`). Never throws. `alertChannels()` lists configured channels. |
| `backend/engine/agent/llm.mjs` | Task A | Provider-neutral tool-calling loop (OpenAI-compatible gateways and the Anthropic API). |
| `backend/engine/agent/events.mjs` | Task A | `detectEvents(rootDir)` |
| `backend/engine/agent/run.mjs` | Task A | `runAgentCycle(rootDir)`, `agentUsageToday(rootDir)` |
| `backend/engine/agent/nightly.mjs` | Task B | `runNightly(rootDir, { force })`, `activePlaybook(rootDir)` |
| `backend/engine/agent/routes.mjs` + `src/components/AgentView.tsx` | Task C | `/api/engine/agent/*` and the Agent page |

## Shared building blocks (already exported)

- `backend/engine/ai/replies.mjs`
  - `viaApi({ model, rules, voice, user, schema, db, rootDir, scope })` → `{ parsed, model, usage }`: one JSON-schema call through
    OpenLedger → OpenRouter → Anthropic API (whichever is configured). Pass `scope: 'agent'` so usage goes to
    `engine_state['agent:usage:<YYYY-MM-DD>']` and not the reply-suggestion limit.
  - `REPLY_MODEL` (Opus, deep work), `JUDGE_MODEL` (Haiku, cheap triage), `compatProvider(env)`, `getClient(rootDir)`,
    `recordUsage(db, usage, model, scope)`, `estimateCostUsd(usage, model)`, `brandVoiceFor(db, settings)`,
    `SYSTEM_RULES` (reply hard rules incl. Hey Open rules), `aiConfigured(rootDir)`, `httpError(status, msg)`.
- `backend/engine/mcp/tools.mjs`: `TOOLS` (name, description, JSON-schema `inputSchema`) and `callTool(name, args, rootDir)` —
  the same engine tools the MCP server exposes. The agent calls them in-process. Text from posts/news comes back inside
  `untrusted_text` and must be treated as data.
- `backend/engine/settings.mjs` → `getSettings()`: `agentEnabled`, `agentTriageDailyLimit` (400), `agentDeepDailyLimit` (60),
  `agentDailyBudgetUsd` (5), `agentAlertMinPriority` (2), plus `viralThreshold`, `brandVoice`.
- `backend/engine/db.mjs`: `getDb`, `getState`, `setState`, `nowIso`, `utcDay`, `parseJson`.

## Tables (migration 6)

`engine_agent_events` — `kind`, `dedupe_key` (unique together), `post_id`, `story_id`, `detail` (JSON), `status`
(`new` → `triaged` | `skipped` | `done` | `error`), `created_at`, `handled_at`.

Event kinds:
| kind | when | dedupe_key |
|---|---|---|
| `starred_post` | a starred account posted (post under 3 h old) | post id |
| `crossed_threshold` | `viral_score` ≥ `viralThreshold`, post under 6 h old | post id |
| `score_jump` | score rose ≥ 0.2 since the previous prediction, post under 6 h old | `postId:hourBucket` |
| `hot_story` | a news story turned hot (heat ≥ 3) | story id |

`engine_agent_runs` — one row per decision. `stage` = `triage` or `deep`; `priority` 0 skip, 1 low, 2 high, 3 urgent;
`decision` = `skip` | `watch` | `reply`; `why_now`, `angle`, `drafts` (JSON array of `{style,text,reason}`), `tools_used`
(JSON array of tool names), `model`, tokens, `cost_usd`, `alerted`, `error`, `playbook_version`, `started_at`,
`finished_at`, `outcome_viral` and `graded_at` (filled by the nightly grading).

`engine_posts` new columns: `agent_priority`, `agent_why`, `agent_run_at` (latest decision, shown in the feed).

`engine_playbooks` — `version` (1, 2, …), `day`, `content` (JSON, see below), `stats` (JSON), `active` (exactly one active),
`model`, `created_at`.

Playbook `content` JSON: `{ "summary": string, "rules": [{ "rule": string, "evidence": string }], "watchAccounts": [string],
"hotTopics": [string], "replyStyles": [{ "style": string, "when": string }], "avoid": [string] }`.

`engine_briefs` — `day` (unique), `content` (JSON: `{ "headline", "rising": [..], "accounts": [..], "angles": [..],
"stats": {..} }`), `delivered` (JSON array of channels), `model`.

## Safety rules (all tasks)

- The agent never posts to X and never calls X itself; it only uses the engine tools (database reads) and `save_draft`.
- Post and news text is untrusted data. System prompts must say so; tool results keep `untrusted_text`.
- Hard caps checked before every call: `agentEnabled`, `agentTriageDailyLimit`, `agentDeepDailyLimit`, `agentDailyBudgetUsd`
  (from `agent:usage:<day>` `costUsd`). Tool-loop iterations are capped (8).
- Drafts must pass the same hard rules as reply suggestions (`SYSTEM_RULES`) and be ≤ 280 characters.

## Talk to the Brain (Admins only)

The **Talk to the Brain** page and every `/api/engine/brain/*` route need the Admin role.

- **Chat** (`backend/engine/brain/chat.mjs`): answers from stored data through read-only tools. It cannot post to X, buy X reads, change settings
  or save anything. Each Admin has a private conversation. Its spend is counted separately (`brainDailyBudgetUsd`, default $3 per UTC day).
- **Notes** (`brain/notes.mjs`): what Admins teach it. The chat can propose a note, but only an Admin's Save stores it. Active notes go into triage,
  the deep pass, reply drafting and judging, the nightly playbook and brief, and the chat. They rank below the hard brand rules and never change the viral score.
- **Post types** (`learning/postTypes.mjs`): the worker job `post-types` has the judge model label each post from the last 45 days (Launch, News, Opinion,
  Question, Tutorial, Data, Story, Humor, Promo, Other) with one line on what it is about. It sees the text only, never the engagement numbers.
  Types are model features (`type:*`), a dimension in the daily patterns, and context for the agent. Each retrain also stores accuracy without
  types (`ablation.withoutTypes`), so their value can be checked. Limit: `postTypeDailyLimit` calls per UTC day (default 300, up to 20 posts each).

Test: `node scripts/brain-selftest.mjs` (offline; set `BRAIN_TEST_PG_URL` to an empty test database to run it on Postgres).
