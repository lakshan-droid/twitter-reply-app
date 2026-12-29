import { mediaFromX } from './media.mjs';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decryptJson, encryptJson, isSupabaseReady, sbRequest } from './supabase.mjs';
import {
  HEYOPEN_ALL_TOPIC,
  HEYOPEN_THEMES,
  HEYOPEN_TOPICS,
  heyOpenEngagementOk,
  heyOpenRejectReason,
  heyOpenRelevance,
  heyOpenThemesFor,
} from './heyopen.mjs';

import { authorKindOf, beatsItsSize } from './engine/criteria.mjs';
export { HEYOPEN_ALL_TOPIC, HEYOPEN_TOPICS };

export const DEFAULT_WATCHLIST_HANDLES = [
  'karpathy',
  'sama',
  'DarioAmodei',
  'fchollet',
  'OfficialLoganK',
  'demishassabis',
  'sundarpichai',
  'thsottiaux',
  'levelsio',
  'VeniceAI',
  'genspark_ai',
  // Hey Open competitor watch
  'ErikVoorhees',
  'chaton_app',
  'VitalikButerin',
  'NousResearch',
  'brian_armstrong',
  'milesdeutscher',
  'swyx',
  'simonw',
  'DrJimFan',
];

const EXCLUDED_HANDLES = new Set(['elonmusk', 'cz_binance']);

const EXCLUDED_TOPIC_REGEX =
  /\b(agi|superintelligence|humanoid|optimus|self-driving|datacenter|data center|h100|b200|tpu|clinical trial|biotech|medicine)\b/i;

export const AI_TOPICS = [
  'Benchmarks / evals',
  'AI & jobs / society',
  'AI for science / research',
  'AI safety / security',
  'Agents / computer use',
  'Coding agents / vibe coding',
  'Consumer apps / features',
  'Image / video generation',
  'Model launch / new model',
  'Open source / open weights',
  'Business / IPO / funding',
  'Prompting / tips / tutorials',
];

export const CRYPTO_AI_TOPICS = [
  'Consumer AI apps in crypto',
  'Decentralized training / open models',
  'Prompting / AI how-tos by crypto KOLs',
  'Decentralized compute / GPU',
  'Data / attribution / ownership',
  'AI agents (general, onchain)',
  'AI x crypto market / trading',
  'Verifiable / private AI (TEE, ZK)',
  'Exchanges / big crypto co. AI moves',
  'AI agents + payments (x402)',
  'Agent tokens / launchpads',
];

export const ALL_23_TOPICS = [...AI_TOPICS, ...CRYPTO_AI_TOPICS];

const KEYWORD_SUFFIX = ' -is:retweet -is:reply lang:en';

/** Topics the merged "All" search covers: the 23 AI topics plus the Hey Open themes not already covered by them. */
export const MERGED_TOPICS = [
  ...ALL_23_TOPICS,
  ...HEYOPEN_THEMES.filter((t) => t.inAll !== false).map((t) => t.name),
];

const FIND_TOPICS = ['Founder posts', 'US politics x crypto, AI, stocks'];
export const TOPIC_QUERIES = {
  All: '(("claude code" OR codex OR "vibe coding" OR "ai agent" OR OpenClaw OR MCP OR LMArena OR "ARC-AGI" OR "SWE-bench") OR (x402 OR "Nous Research" OR "uncensored ai" OR "open weights")) -is:retweet -is:reply lang:en',
  // Tab 1: AI (12 topics)
  'Benchmarks / evals': '(LMArena OR "ARC-AGI" OR "SWE-bench" OR GPQA OR HLE OR benchmark OR evals OR SOTA) -is:retweet -is:reply lang:en',
  'AI & jobs / society': '("AI jobs" OR "white-collar" OR "future of software" OR "AI education" OR "AI policy") -is:retweet -is:reply lang:en',
  'AI for science / research': '("AI research" OR "math proof" OR interpretability OR arxiv OR "research paper" AI) -is:retweet -is:reply lang:en',
  'AI safety / security': '("AI safety" OR "AI security" OR alignment OR sandboxing OR vulnerability OR "prompt injection") -is:retweet -is:reply lang:en',
  'Agents / computer use': '(OpenClaw OR Hermes OR MCP OR "computer use" OR "AI agent" OR "agent memory" OR "coding agent" OR "no-code agent") -is:retweet -is:reply lang:en',
  'Coding agents / vibe coding': '(Codex OR "Claude Code" OR Cursor OR Copilot OR "vibe coding") -is:retweet -is:reply lang:en',
  'Consumer apps / features': '(ChatGPT OR Gemini OR Claude OR "voice AI" OR "AI memory") -is:retweet -is:reply lang:en',
  'Image / video generation': '(Veo OR Sora OR "Gemini Omni" OR "Nano Banana" OR Midjourney OR "AI video" OR "AI video generator" OR "AI image") -is:retweet -is:reply lang:en',
  'Model launch / new model': '(Opus OR Sonnet OR Fable OR Gemini OR Kimi OR MiniMax OR Qwen OR DeepSeek OR Grok OR "GPT-5") -is:retweet -is:reply lang:en',
  'Open source / open weights': '("open weights" OR "open-weight" OR "open source AI" OR "open source model" OR "open models" OR Qwen OR DeepSeek OR GLM OR Kimi OR Llama OR Gemma) -is:retweet -is:reply lang:en',
  'Business / IPO / funding': '("AI valuation" OR "AI revenue" OR "AI funding" OR "AI IPO" OR "enterprise AI") -is:retweet -is:reply lang:en',
  'Prompting / tips / tutorials': '("Claude tips" OR "Codex tips" OR "prompting" OR "AI workflow" OR "skills setup") -is:retweet -is:reply lang:en',
  // Tab 2: Crypto x AI (11 topics)
  'Consumer AI apps in crypto': '(VeniceAI OR "crypto AI app" OR "onchain AI" OR "Web3 AI" OR "AI wallet") -is:retweet -is:reply lang:en',
  'Decentralized training / open models': '("Nous Research" OR Gensyn OR PrimeIntellect OR "decentralized training" OR "open models" crypto) -is:retweet -is:reply lang:en',
  'Prompting / AI how-tos by crypto KOLs': '(("crypto" OR "web3" OR "onchain") ("AI workflow" OR "claude code" OR "prompting" OR "AI agent" OR "cursor")) -is:retweet -is:reply lang:en',
  'Decentralized compute / GPU': '(Aethir OR Akash OR Render OR io.net OR "decentralized compute" OR "GPU network") -is:retweet -is:reply lang:en',
  'Data / attribution / ownership': '(Vana OR Grass OR Sahara OR Ocean OR "AI data" OR "data ownership" OR "data attribution" crypto) -is:retweet -is:reply lang:en',
  'AI agents (general, onchain)': '("onchain agent" OR "AI agent" OR Virtuals OR aixbt OR ai16z OR ElizaOS OR "agent framework" crypto) -is:retweet -is:reply lang:en',
  'AI x crypto market / trading': '(Bittensor OR TAO OR Virtuals OR aixbt OR "AI coins" OR "AI tokens" OR "AI trading" crypto) -is:retweet -is:reply lang:en',
  'Verifiable / private AI (TEE, ZK)': '("verifiable AI" OR "zkML" OR "TEE" AI OR "confidential AI" OR Phala OR Modulus OR "private AI" crypto) -is:retweet -is:reply lang:en',
  'Exchanges / big crypto co. AI moves': '((Coinbase OR Binance OR OKX OR Kraken OR Circle OR Stripe) ("AI agent" OR "x402" OR "AI" OR "MCP")) -is:retweet -is:reply lang:en',
  'AI agents + payments (x402)': '(x402 OR "ERC-8004" OR "agent payments" OR "agent wallet" OR "USDC" "AI agent") -is:retweet -is:reply lang:en',
  'Agent tokens / launchpads': '("agent launchpad" OR Virtuals OR Clanker OR "agent token" OR Pump.fun AI OR "AI launchpad") -is:retweet -is:reply lang:en',
  // Legacy aliases kept compatible
  'Crypto x AI': '(x402 OR "ERC-8004" OR "Nous Research" OR Hermes OR "agent wallet" OR Aethir OR Bittensor OR TAO OR Virtuals OR aixbt OR ai16z OR "verifiable AI") -is:retweet -is:reply lang:en',
  'Vibe coding': '(Codex OR "Claude Code" OR Cursor OR Copilot OR "vibe coding") -is:retweet -is:reply lang:en',
  'AI & data': '("AI agent" OR MCP OR benchmark OR evals OR "AI research") -is:retweet -is:reply lang:en',
  'Multimodal AI': '(Veo OR Sora OR "Gemini Omni" OR "Nano Banana" OR Midjourney OR "AI video" OR "voice AI") -is:retweet -is:reply lang:en',
  'Uncensored AI': '("uncensored ai" OR "open weights" OR "local LLM" OR Qwen OR DeepSeek OR Llama OR VeniceAI) -is:retweet -is:reply lang:en',
  Web3: '(x402 OR "ERC-8004" OR "Nous Research" OR Aethir OR Bittensor OR Virtuals OR aixbt OR Solana OR Base) -is:retweet -is:reply lang:en',
  // What the plan looks for. Chosen by hand only: they are not part of "All", which would cost more.
  'Founder posts': '("building in public" OR "my startup" OR "my SaaS" OR "first customer" OR "quit my job" OR "I just launched" OR "we just launched" OR "our MRR" OR "bootstrapped") -is:retweet -is:reply lang:en',
  'US politics x crypto, AI, stocks': '((Trump OR Congress OR Senate OR "White House" OR "executive order" OR tariffs) (crypto OR bitcoin OR stablecoin OR "artificial intelligence" OR OpenAI OR Nvidia OR "stock market")) -is:retweet -is:reply lang:en',
  // Hey Open themes (backend/heyopen.mjs): one query each.
  ...Object.fromEntries(HEYOPEN_THEMES.map((t) => [t.name, `${t.query}${KEYWORD_SUFFIX}`])),
};

/** A Hey Open digest looks at the last 4 hours (or since the last fetch), matching the 4-hour schedule. */
const HEYOPEN_HOURS_BACK = 4;
const MAX_KEYWORD_PAGES = 5;
const isHeyOpenTopic = (topic) => topic === HEYOPEN_ALL_TOPIC || HEYOPEN_TOPICS.includes(topic);
const keywordCursorsInMemory = new Map();
const queryKey = (query) => crypto.createHash('sha256').update(query).digest('hex');

// Pack whole term groups so nested AND/OR expressions keep their meaning.
const mergedQueryCache = new Map();
export function buildMergedTopicQueries(topics = MERGED_TOPICS) {
  const cacheKey = topics.join('\n');
  if (!mergedQueryCache.has(cacheKey)) mergedQueryCache.set(cacheKey, packTopicQueries(topics));
  return [...mergedQueryCache.get(cacheKey)];
}

function packTopicQueries(topics) {
  const groups = topics.map((name) => TOPIC_QUERIES[name].slice(0, -KEYWORD_SUFFIX.length))
    .sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
  const capacity = 512 - KEYWORD_SUFFIX.length - 2 + 4;
  const lowerBound = Math.ceil(groups.reduce((n, g) => n + g.length + 4, 0) / capacity);
  for (let count = lowerBound; count <= groups.length; count += 1) {
    const bins = Array.from({ length: count }, () => ({ size: 0, groups: [] }));
    const pack = (index) => {
      if (index === groups.length) return true;
      const group = groups[index];
      const seenSizes = new Set();
      for (const bin of bins) {
        if (seenSizes.has(bin.size) || bin.size + group.length + 4 > capacity) continue;
        seenSizes.add(bin.size);
        bin.size += group.length + 4;
        bin.groups.push(group);
        if (pack(index + 1)) return true;
        bin.groups.pop();
        bin.size -= group.length + 4;
        if (!bin.size) break;
      }
      return false;
    };
    if (pack(0)) return bins.map((bin) => `(${bin.groups.join(' OR ')})${KEYWORD_SUFFIX}`);
  }
  throw new Error('A topic query exceeds the X query limit');
}

async function loadSyncCursors(rootDir) {
  let cursors = {};
  try {
    if (await isSupabaseReady(rootDir)) {
      const rows = await sbRequest('echo_kv_state?key=eq.sync_cursors&select=value', { rootDir });
      cursors = rows?.[0]?.value || {};
    }
  } catch {
    // Local development and temporary Supabase outages keep process-local cursors.
  }
  const keywordCursors = { ...(cursors.keywordCursors || {}) };
  for (const [key, id] of Object.entries(keywordCursorsInMemory.get(rootDir) || {})) {
    keywordCursors[key] = maxTweetId(keywordCursors[key], id);
  }
  return { ...cursors, keywordCursors };
}

async function saveKeywordCursors(updates, rootDir) {
  const cursors = await loadSyncCursors(rootDir);
  for (const [key, id] of Object.entries(updates)) {
    cursors.keywordCursors[key] = maxTweetId(cursors.keywordCursors[key], id);
  }
  keywordCursorsInMemory.set(rootDir, cursors.keywordCursors);
  try {
    if (await isSupabaseReady(rootDir)) {
      await sbRequest('echo_kv_state?on_conflict=key', { method: 'POST', prefer: 'resolution=merge-duplicates',
        body: [{ key: 'sync_cursors', value: cursors, updated_at: new Date().toISOString() }], rootDir });
    }
  } catch {
    // The memory copy still prevents repeats within this process.
  }
}

const AVATAR_TONES = ['coral', 'slate', 'emerald', 'indigo'];

export function isServerlessRuntime() {
  return Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
}

export function cleanEnvToken(val) {
  return String(val || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/^Bearer\s+/i, '')
    .trim();
}

export function getRuntimeDataDir(rootDir = process.cwd()) {
  if (isServerlessRuntime()) {
    return '/tmp/xreply-data';
  }
  return path.join(rootDir, 'backend');
}

export function loadEnvFile(rootDir = process.cwd()) {
  const envPath = path.join(rootDir, '.env');
  const vars = { ...process.env };
  if (!fs.existsSync(envPath)) return vars;

  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!vars[key]) {
      vars[key] = val;
    }
  }
  return vars;
}

export function formatTimeAgo(ageMin) {
  if (ageMin < 1) return 'Just now';
  if (ageMin < 60) return `${ageMin}m ago`;
  const hrs = Math.floor(ageMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

export function formatTimestampLabel(date) {
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function classifySubtopic(text, fallbackTopic = '') {
  const lower = text.toLowerCase();
  if (/(x402|erc-8004|agent payment|agent wallet)/.test(lower)) return 'AI agents + payments (x402)';
  if (/(verifiable ai|zkml|confidential ai|phala|modulus)/.test(lower)) return 'Verifiable / private AI (TEE, ZK)';
  if (/(aethir|akash|io\.net|decentralized compute|gpu network)/.test(lower)) return 'Decentralized compute / GPU';
  if (/(nous research|gensyn|primeintellect|decentralized training)/.test(lower)) return 'Decentralized training / open models';
  if (/(vana|grass|sahara|data ownership|data attribution)/.test(lower)) return 'Data / attribution / ownership';
  if (/(agent launchpad|clanker|agent token|ai launchpad)/.test(lower)) return 'Agent tokens / launchpads';
  if (/(lmarena|arc-agi|swe-bench|gpqa|hle|benchmark|sota|eval)/.test(lower)) return 'Benchmarks / evals';
  if (/(codex|claude code|cursor|copilot|vibe cod)/.test(lower)) return 'Coding agents / vibe coding';
  if (/(openclaw|hermes|mcp|computer use|agent memory|agent framework)/.test(lower)) return 'Agents / computer use';
  if (/(bittensor|tao|virtuals|aixbt|ai16z)/.test(lower)) return 'AI x crypto market / trading';
  if (/(veo|sora|gemini omni|nano banana|midjourney|video gen|image gen)/.test(lower)) return 'Image / video generation';
  if (/(open weight|open-source|deepseek|qwen|kimi|minimax|llama|gemma|uncensored)/.test(lower)) return 'Open source / open weights';
  if (/(gpt-5|opus|sonnet|fable|grok|new model|model launch)/.test(lower)) return 'Model launch / new model';
  if (/(safety|alignment|sandboxing|vulnerability|prompt injection|cryptography)/.test(lower)) return 'AI safety / security';
  if (/(valuation|revenue|funding|ipo|enterprise)/.test(lower)) return 'Business / IPO / funding';
  if (/(jobs|white-collar|education|policy|government)/.test(lower)) return 'AI & jobs / society';
  if (/(arxiv|paper|math proof|interpretability|research)/.test(lower)) return 'AI for science / research';
  if (/(prompt|how-to|tutorial|workflow|skills setup)/.test(lower)) return 'Prompting / tips / tutorials';
  if (/(chatgpt|gemini|claude|voice|memory)/.test(lower)) return 'Consumer apps / features';
  if (fallbackTopic && fallbackTopic !== 'All') return fallbackTopic;
  return 'AI & data';
}

export function classifyCategories(text, fallbackTopic) {
  const lower = text.toLowerCase();
  const matched = [];
  if (/(uncensored|open weight|local llm|ollama|llama|deepseek|qwen|venice)/.test(lower)) {
    matched.push('Uncensored AI');
  }
  if (/(vibe cod|cursor|windsurf|claude code|codex|copilot|coding agent)/.test(lower)) {
    matched.push('Vibe coding');
  }
  if (/(multimodal|video|audio|voice|vision|image gen|sora|veo|midjourney)/.test(lower)) {
    matched.push('Multimodal AI');
  }
  if (/(x402|erc-8004|nous research|aethir|bittensor|virtuals|aixbt|ai16z|web3|crypto|solana|ethereum|base|defi|onchain|bnb|binance)/.test(lower)) {
    matched.push('Web3');
  }
  if (/(ai|llm|agent|data|rag|eval|benchmark|model|openai|anthropic|gemini|genspark|grok)/.test(lower)) {
    matched.push('AI & data');
  }
  if (matched.length === 0) {
    matched.push(fallbackTopic && fallbackTopic !== 'All' ? 'AI & data' : 'AI & data');
  }
  return matched.slice(0, 2);
}

function engagementRank(p) {
  return (p.likes || 0) + (p.reposts || 0) * 2 + (p.replies || 0) * 1.5;
}

/** Engagement, boosted for posts in the conversations Hey Open wants to be part of. */
function relevanceRank(p) {
  return engagementRank(p) * (1 + 0.3 * (p.heyOpenScore || 0));
}

// Only for local testing against a fake X server; never set in production.
const X_API_BASE = (process.env.X_API_BASE_URL || 'https://api.x.com').replace(/\/$/, '');
const TWEET_FIELDS = 'public_metrics,created_at,author_id,entities,attachments,note_tweet,referenced_tweets,conversation_id,possibly_sensitive';
// created_at lets the filters skip brand-new (often bot) accounts; extra fields cost nothing.
const USER_FIELDS = 'name,username,public_metrics,verified,verified_type,description,created_at';
// The pictures and videos themselves. They come with the post, so asking for them is no extra read.
const MEDIA_FIELDS = 'type,url,preview_image_url,width,height,alt_text,variants';
const TWEET_EXPANSIONS = 'author_id,attachments.media_keys';

/** Put each post's media types (photo/video/animated_gif) on the post itself. */
function attachMediaTypes(payload) {
  const tweets = Array.isArray(payload?.data) ? payload.data : [];
  const media = new Map((payload?.includes?.media || []).map((m) => [m.media_key, m]));
  for (const t of tweets) {
    const original = { ...t };
    const list = (t.attachments?.media_keys || []).map((k) => media.get(k)).filter(Boolean);
    Object.defineProperty(t, '_raw', { value: { tweet: original, media: list } });
    t._mediaTypes = list.map((m) => m.type);
  }
  return tweets;
}

export async function runXSearch({
  bearerToken,
  searchQuery,
  maxResults,
  sortOrder = 'relevancy',
  hoursBack = 24,
  sinceId = '',
  // The engine watcher passes its own window start and paging token.
  startTime,
  nextToken,
}) {
  const clampedMax = Math.max(10, Math.min(100, Number(maxResults) || 50));
  const paramsObj = {
    query: searchQuery,
    sort_order: sortOrder,
    max_results: String(clampedMax),
    // Extra fields cost nothing (X bills per post returned) and feed the learning engine.
    'tweet.fields': TWEET_FIELDS,
    expansions: TWEET_EXPANSIONS,
    'user.fields': USER_FIELDS,
    'media.fields': MEDIA_FIELDS,
  };
  if (sinceId && /^\d+$/.test(String(sinceId))) {
    paramsObj.since_id = String(sinceId);
  } else {
    const start = startTime ? new Date(startTime).getTime() : Date.now() - Math.max(1, hoursBack) * 60 * 60 * 1000;
    paramsObj.start_time = new Date(start).toISOString().replace(/\.\d{3}Z$/, 'Z');
  }
  if (nextToken) paramsObj.next_token = String(nextToken);
  const params = new URLSearchParams(paramsObj);

  const apiUrl = `${X_API_BASE}/2/tweets/search/recent?${params.toString()}`;
  const response = await fetch(apiUrl, {
    headers: {
      Authorization: `Bearer ${bearerToken}`,
    },
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = payload?.detail || payload?.title || `X API error (${response.status})`;
    const err = new Error(detail);
    err.status = response.status;
    err.errors = payload.errors;
    const reset = Number(response.headers.get('x-rate-limit-reset'));
    if (Number.isFinite(reset) && reset > 0) err.retryAt = reset * 1000;
    throw err;
  }

  return {
    tweets: attachMediaTypes(payload),
    users: Array.isArray(payload.includes?.users) ? payload.includes.users : [],
    newestId: payload.meta?.newest_id || null,
    nextToken: payload.meta?.next_token || null,
  };
}

/**
 * Fresh numbers for posts we already know (up to 100 ids per call).
 * Billed per post returned, so callers must check the read budget first.
 */
export async function lookupTweets({ ids, rootDir = process.cwd() }) {
  const env = loadEnvFile(rootDir);
  const bearerToken = cleanEnvToken(env.X_API_BEARER_TOKEN);
  if (!bearerToken) {
    const err = new Error('X_API_BEARER_TOKEN is not configured in .env');
    err.status = 401;
    throw err;
  }
  const clean = [...new Set((ids || []).map(String).filter((id) => /^\d+$/.test(id)))].slice(0, 100);
  if (clean.length === 0) return { tweets: [], users: [] };
  const params = new URLSearchParams({
    ids: clean.join(','),
    'tweet.fields': TWEET_FIELDS,
    expansions: TWEET_EXPANSIONS,
    'user.fields': USER_FIELDS,
    'media.fields': MEDIA_FIELDS,
  });
  const response = await fetch(`${X_API_BASE}/2/tweets?${params.toString()}`, {
    headers: { Authorization: `Bearer ${bearerToken}` },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const err = new Error(payload?.detail || payload?.title || `X API error (${response.status})`);
    err.status = response.status;
    throw err;
  }
  return {
    tweets: attachMediaTypes(payload),
    users: Array.isArray(payload.includes?.users) ? payload.includes.users : [],
  };
}

/**
 * applyFilters: the app's feed only shows posts with 3K+ views (and 10+ likes for
 * keyword search). The engine turns this off: it needs brand-new posts, before
 * they have views, to catch them early.
 */
export function mapTweets({ tweets, users, source, priority, topic, existingSet, now, applyFilters = true, stats = null }) {
  const usersById = new Map(users.map((u) => [u.id, u]));
  // Counts why posts were dropped, for the fetch summary.
  const drop = (reason) => {
    if (stats) stats[reason] = (stats[reason] || 0) + 1;
    return null;
  };

  return tweets
    .map((tweet, idx) => {
      const user = usersById.get(tweet.author_id) || {};
      const username = user.username || 'x_user';
      if (EXCLUDED_HANDLES.has(username.toLowerCase())) {
        return null;
      }
      const handle = `@${username}`;
      const authorName = user.name || username;
      const tweetUrl = `https://x.com/${username}/status/${tweet.id}`;

      if (existingSet.has(tweetUrl.toLowerCase())) {
        return null;
      }
      if (applyFilters && source === 'Keyword Search' && EXCLUDED_TOPIC_REGEX.test(tweet.text || '')) {
        return drop('off-topic');
      }

      const metrics = tweet.public_metrics || {};
      const likes = metrics.like_count ?? 0;
      const reposts = metrics.retweet_count ?? 0;
      const replies = metrics.reply_count ?? 0;
      const views = metrics.impression_count ?? 0;
      const quotes = metrics.quote_count ?? 0;
      const bookmarks = metrics.bookmark_count ?? 0;

      const createdAt = tweet.created_at ? new Date(tweet.created_at) : new Date(now);
      const ageMin = Math.max(1, Math.round((now - createdAt.getTime()) / 60000));
      const followers = user.public_metrics?.followers_count ?? 0;
      const fullText = tweet.note_tweet?.text || tweet.text || '';
      const heyOpenThemes = heyOpenThemesFor(fullText, username);
      const mediaTypes = tweet._mediaTypes || [];
      const cashtagCount = (tweet.entities?.cashtags || []).length;
      const hashtagCount = (tweet.entities?.hashtags || []).length;
      if (applyFilters) {
        if (ageMin > 24 * 60) {
          return drop('older than 24h');
        }
        const keyword = source === 'Keyword Search';
        if (keyword && heyOpenThemes.length) {
          // Hey Open posts: lower view bar (3-hour digest), but spam, bots and explicit media are dropped.
          const candidate = { text: tweet.text, fullText, handle, likes, views, authorFollowers: followers, mediaTypes,
            cashtagCount, hashtagCount, heyOpenThemes, possiblySensitive: tweet.possibly_sensitive };
          const reason = heyOpenRejectReason(candidate, user, now);
          if (reason) return drop(reason);
          if (!heyOpenEngagementOk(candidate)) return drop('low engagement');
        } else {
          // A small account that does far more than its size is what we look for, unless it is spam or a bot.
          const small = beatsItsSize({ views, likes, followers })
            && !heyOpenRejectReason({ text: fullText, handle, authorFollowers: followers, mediaTypes, cashtagCount, hashtagCount, possiblySensitive: tweet.possibly_sensitive }, user, now);
          if (views < MIN_POST_VIEWS && !small) {
            return drop(`under ${MIN_POST_VIEWS} views`);
          }
          if (keyword && likes < 10) {
            return drop('under 10 likes');
          }
        }
      }
      existingSet.add(tweetUrl.toLowerCase());
      const momentum = Math.max(1, Math.round(views / ageMin));
      const weightedEng = likes + reposts * 2 + replies * 1.5;
      const breakoutRatio = followers > 0 ? weightedEng / followers : 0;
      const viralStatus =
        likes >= 50 || reposts >= 15 || views >= 25000
          ? 'Viral'
          : ageMin <= 240 && (momentum >= 40 || (breakoutRatio >= 0.01 && likes >= 5))
          ? 'Rising'
          : 'Normal';

      const categories = classifyCategories(tweet.text || '', topic);
      // These two are about who writes or the angle, so the text alone would sort them elsewhere.
      const subtopic = FIND_TOPICS.includes(topic) ? topic : classifySubtopic(tweet.text || '', isHeyOpenTopic(topic) ? '' : topic);
      const heyOpenScore = heyOpenRelevance(heyOpenThemes);

      const initials =
        authorName
          .replace(/[^\p{L}\p{N}\s]/gu, ' ')
          .trim()
          .split(/\s+/)
          .filter(Boolean)
          .map((w) => Array.from(w)[0] || '')
          .join('')
          .slice(0, 2)
          .toUpperCase() || Array.from(handle.replace(/^@/, ''))[0]?.toUpperCase() || 'X';

      const post = {
        id: Number(tweet.id.slice(-9)) || Date.now() + idx,
        xPostId: tweet.id,
        authorName,
        handle,
        initials,
        avatarTone: priority === 'High' ? 'coral' : AVATAR_TONES[idx % AVATAR_TONES.length],
        categories,
        subtopic,
        viralStatus,
        source,
        priority,
        text: tweet.text || '',
        tweetUrl,
        timeAgo: formatTimeAgo(ageMin),
        timestampLabel: formatTimestampLabel(createdAt),
        likes,
        reposts,
        replies,
        views,
        momentum,
        ageMin,
        why:
          priority === 'High'
            ? `High-Priority Watchlist (${handle}) · ${likes.toLocaleString()} likes, ${views.toLocaleString()} views (${momentum.toLocaleString()} views/min).`
            : `${heyOpenThemes.length ? `Hey Open: ${heyOpenThemes.map((t) => t.replace(/^Hey Open: /, '')).join(', ')} · ` : 'Live AI / Viral Search · '}${likes.toLocaleString()} likes, ${views.toLocaleString()} views (${momentum.toLocaleString()} views/min).`,
        // Written by Claude (backend/engine/ai/replies.mjs), not templates.
        aiSuggestions: [],
        status: 'New',
        ownerId: null,
        eligibleForApi: true,
        replyAccount: '@company_official',
        lockUntil: 0,
        // For the learning engine
        authorFollowers: followers,
        authorKind: authorKindOf(user),
        postedAt: createdAt.toISOString(),
        quotes,
        bookmarks,
        fullText,
        mediaTypes,
        // Marked sensitive by X: say that there is media, but do not show it.
        media: tweet.possibly_sensitive ? [] : mediaFromX(tweet._raw?.media),
        isLongPost: Boolean(tweet.note_tweet),
        urls: (tweet.entities?.urls || []).map((u) => u.expanded_url || u.url || '').filter(Boolean),
        hashtagCount,
        cashtagCount,
        possiblySensitive: Boolean(tweet.possibly_sensitive),
        // Hey Open themes this post belongs to and how closely it fits (backend/heyopen.mjs).
        heyOpenThemes,
        heyOpenScore,
      };
      Object.defineProperty(post, 'raw', { value: {
        tweet: tweet._raw?.tweet || tweet,
        user: usersById.get(tweet.author_id) || null,
        ...(tweet._raw ? { media: tweet._raw.media } : {}),
      } });
      return post;
    })
    .filter(Boolean);
}

function getXAccountsPath(rootDir = process.cwd()) {
  return path.join(getRuntimeDataDir(rootDir), 'x-accounts.json');
}

export function loadXAccountsStore(rootDir = process.cwd()) {
  const storePath = getXAccountsPath(rootDir);
  let accounts = [];
  if (fs.existsSync(storePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(storePath, 'utf8'));
      if (Array.isArray(parsed?.accounts)) {
        accounts = parsed.accounts;
      }
    } catch {
      accounts = [];
    }
  }

  // First use only: take the account from .env. An empty store means every account was removed on purpose.
  if (!fs.existsSync(storePath)) {
    const env = loadEnvFile(rootDir);
    if (env.X_OAUTH2_ACCESS_TOKEN && env.X_CONNECTED_USERNAME) {
      accounts.push({
        username: env.X_CONNECTED_USERNAME.replace(/^@/, ''),
        name: env.X_CONNECTED_USERNAME.replace(/^@/, ''),
        label: 'Main Company',
        authType: 'oauth2',
        accessToken: env.X_OAUTH2_ACCESS_TOKEN,
        refreshToken: env.X_OAUTH2_REFRESH_TOKEN || '',
        connectedAt: new Date().toISOString(),
      });
      saveXAccountsStore(accounts, rootDir);
    } else if (
      env.X_API_ACCESS_TOKEN &&
      env.X_API_ACCESS_TOKEN_SECRET &&
      env.X_CONNECTED_USERNAME
    ) {
      accounts.push({
        username: env.X_CONNECTED_USERNAME.replace(/^@/, ''),
        name: env.X_CONNECTED_USERNAME.replace(/^@/, ''),
        label: 'Main Company',
        authType: 'oauth1',
        accessToken: env.X_API_ACCESS_TOKEN,
        accessTokenSecret: env.X_API_ACCESS_TOKEN_SECRET,
        connectedAt: new Date().toISOString(),
      });
      saveXAccountsStore(accounts, rootDir);
    }
  }

  return accounts;
}

function saveXAccountsStore(accounts, rootDir = process.cwd()) {
  const storePath = getXAccountsPath(rootDir);
  fs.mkdirSync(path.dirname(storePath), { recursive: true });
  fs.writeFileSync(storePath, JSON.stringify({ accounts }, null, 2), 'utf8');
}

function upsertXAccount(account, rootDir = process.cwd()) {
  const accounts = loadXAccountsStore(rootDir);
  const cleanUser = String(account.username || '').replace(/^@/, '').trim();
  const idx = accounts.findIndex(
    (a) => a.username.toLowerCase() === cleanUser.toLowerCase()
  );
  const entry = {
    ...account,
    username: cleanUser,
    // Reconnecting or renewing a token keeps the account's name tag and its place in the list.
    label: account.label || accounts[idx]?.label || (accounts.length === 0 ? 'Main Company' : 'Sub-Product'),
    connectedAt: accounts[idx]?.connectedAt || new Date().toISOString(),
  };
  if (idx >= 0) {
    accounts[idx] = { ...accounts[idx], ...entry };
  } else {
    accounts.push(entry);
  }
  saveXAccountsStore(accounts, rootDir);
  const saved = accounts[idx >= 0 ? idx : accounts.length - 1];
  return { accounts, saved };
}

/** True when the account is stored somewhere that survives a restart. */
async function syncXAccountToSupabase(account, rootDir = process.cwd()) {
  try {
    if (!(await isSupabaseReady(rootDir))) return !isServerlessRuntime();
    await sbRequest('echo_x_accounts?on_conflict=username', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: [
        {
          username: account.username,
          name: account.name || account.username,
          label: account.label || 'Company Account',
          auth_type: account.authType || 'oauth2',
          encrypted_tokens: encryptJson(
            {
              accessToken: account.accessToken || '',
              refreshToken: account.refreshToken || '',
              accessTokenSecret: account.accessTokenSecret || '',
            },
            rootDir
          ),
          connected_at: account.connectedAt || new Date().toISOString(),
        },
      ],
      rootDir,
    });
    return true;
  } catch (err) {
    console.error('[x] could not save the account to Supabase:', err?.message || err);
    return !isServerlessRuntime();
  }
}

export async function ensureXAccountsLoaded(rootDir = process.cwd(), forceSupabase = isServerlessRuntime()) {
  const existing = loadXAccountsStore(rootDir);
  if (!forceSupabase && existing.length > 0) return existing;
  try {
    if (!(await isSupabaseReady(rootDir))) return existing;
    const rows = await sbRequest('echo_x_accounts?select=*&order=connected_at.asc', { rootDir });
    if (!Array.isArray(rows) || rows.length === 0) return existing;
    const hydrated = rows
      .map((r) => {
        const tokens = decryptJson(r.encrypted_tokens, rootDir);
        if (!tokens) return null;
        return {
          username: r.username,
          name: r.name || r.username,
          label: r.label || 'Company Account',
          authType: r.auth_type || 'oauth2',
          accessToken: tokens.accessToken || '',
          refreshToken: tokens.refreshToken || '',
          accessTokenSecret: tokens.accessTokenSecret || '',
          connectedAt: r.connected_at || new Date().toISOString(),
        };
      })
      .filter(Boolean);
    if (hydrated.length === 0) return existing;
    saveXAccountsStore(hydrated, rootDir);
    return hydrated;
  } catch {
    return existing;
  }
}

const sameHandle = (username) => {
  const clean = String(username || '').replace(/^@/, '').trim().toLowerCase();
  return (a) => a.username.toLowerCase() === clean;
};

/** Removes it from the shared store first, or it would come back on the next load. */
export async function removeXAccount(username, rootDir = process.cwd()) {
  const accounts = await ensureXAccountsLoaded(rootDir);
  const found = accounts.find(sameHandle(username));
  if (found && (await isSupabaseReady(rootDir))) {
    await sbRequest(`echo_x_accounts?username=eq.${encodeURIComponent(found.username)}`, { method: 'DELETE', rootDir });
  }
  saveXAccountsStore(accounts.filter((a) => a !== found), rootDir);
  return getXApiConfigStatus(rootDir);
}

export async function labelXAccount(username, label, rootDir = process.cwd()) {
  const clean = String(label || '').trim().slice(0, 40);
  const accounts = await ensureXAccountsLoaded(rootDir);
  const found = accounts.find(sameHandle(username));
  if (!clean || !found) throw Object.assign(new Error(found ? 'Write a name first.' : 'This X account is not connected.'), { status: found ? 400 : 404 });
  if (await isSupabaseReady(rootDir)) {
    await sbRequest(`echo_x_accounts?username=eq.${encodeURIComponent(found.username)}`, { method: 'PATCH', body: { label: clean }, rootDir });
  }
  saveXAccountsStore(accounts.map((a) => (a === found ? { ...a, label: clean } : a)), rootDir);
  return getXApiConfigStatus(rootDir);
}

export function getXApiConfigStatus(rootDir = process.cwd()) {
  const env = loadEnvFile(rootDir);
  const accounts = loadXAccountsStore(rootDir);
  const safeAccounts = accounts.map((a) => ({
    username: a.username,
    name: a.name || a.username,
    label: a.label || 'Company Account',
    authType: a.authType,
    connectedAt: a.connectedAt,
  }));
  return {
    configured: Boolean(env.X_API_BEARER_TOKEN),
    hasConsumerKey: Boolean(env.X_API_CONSUMER_KEY),
    hasOAuth2Client: Boolean(env.X_OAUTH_CLIENT_ID && env.X_OAUTH_CLIENT_SECRET),
    canPost: safeAccounts.length > 0,
    connectedUsername: safeAccounts[0]?.username || env.X_CONNECTED_USERNAME || null,
    connectedAccounts: safeAccounts,
  };
}

const pendingOAuthStates = new Map();

function getOAuthStateKey(env) {
  const secret =
    env.X_OAUTH_CLIENT_SECRET || env.SESSION_SECRET || env.SUPABASE_SECRET_KEY || 'xreply-oauth-fallback';
  return crypto.createHash('sha256').update(String(secret)).digest();
}

function encodeStatelessOAuthState(payload, env) {
  const key = getOAuthStateKey(env);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function decodeStatelessOAuthState(state, env) {
  const parts = String(state || '').split('.');
  if (parts.length !== 3) return null;
  try {
    const key = getOAuthStateKey(env);
    const [ivB64, tagB64, dataB64] = parts;
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64url')),
      decipher.final(),
    ]);
    const parsed = JSON.parse(decrypted.toString('utf8'));
    if (!parsed || Date.now() - Number(parsed.createdAt || 0) > 15 * 60 * 1000) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function startXOAuth2(rootDir = process.cwd(), originUrl = 'http://localhost:5173') {
  const env = loadEnvFile(rootDir);
  const clientId = String(env.X_OAUTH_CLIENT_ID || '').trim().replace(/^["']|["']$/g, '');
  if (!clientId) {
    throw new Error('X_OAUTH_CLIENT_ID is not configured in .env');
  }
  const rawEnvCallback = String(env.X_OAUTH_CALLBACK_URL || '').trim();
  const useEnvCallback =
    rawEnvCallback && (!isServerlessRuntime() || !rawEnvCallback.includes('localhost'));
  const callbackUrl = useEnvCallback ? rawEnvCallback : `${originUrl}/api/x/callback`;
  const codeVerifier = crypto.randomBytes(32).toString('base64url');
  const codeChallenge = crypto
    .createHash('sha256')
    .update(codeVerifier)
    .digest('base64url');

  const statePayload = {
    codeVerifier,
    callbackUrl,
    createdAt: Date.now(),
  };
  const state = encodeStatelessOAuthState(statePayload, env);
  pendingOAuthStates.set(state, statePayload);

  // Clean stale states older than 15 minutes
  for (const [k, v] of pendingOAuthStates.entries()) {
    if (Date.now() - v.createdAt > 15 * 60 * 1000) {
      pendingOAuthStates.delete(k);
    }
  }

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: callbackUrl,
    scope: 'tweet.read tweet.write users.read offline.access',
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  return {
    authUrl: `https://x.com/i/oauth2/authorize?${params.toString()}`,
    state,
    callbackUrl,
  };
}

export async function handleXOAuth2Callback({ code, state, rootDir = process.cwd() }) {
  const env = loadEnvFile(rootDir);
  const entry = pendingOAuthStates.get(state) || decodeStatelessOAuthState(state, env);
  if (!entry) {
    throw new Error('Invalid or expired OAuth state. Please click Authorize with X again.');
  }
  pendingOAuthStates.delete(state);
  const clientId = String(env.X_OAUTH_CLIENT_ID || '').trim().replace(/^["']|["']$/g, '');
  const clientSecret = String(env.X_OAUTH_CLIENT_SECRET || '').trim().replace(/^["']|["']$/g, '');
  if (!clientId) {
    throw new Error('X_OAUTH_CLIENT_ID must be set in environment variables');
  }

  const bodyParams = new URLSearchParams({
    code,
    grant_type: 'authorization_code',
    redirect_uri: entry.callbackUrl,
    code_verifier: entry.codeVerifier,
    client_id: clientId,
  });

  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (clientSecret) {
    const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    headers.Authorization = `Basic ${basicAuth}`;
  }

  let tokenRes = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers,
    body: bodyParams.toString(),
  });
  let tokenData = await tokenRes.json().catch(() => ({}));

  // Retry without Basic header if X app is configured as a Public/Native client
  if (!tokenRes.ok && clientSecret && String(tokenData?.error_description || tokenData?.error || '').toLowerCase().includes('authorization header')) {
    tokenRes = await fetch('https://api.x.com/2/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: bodyParams.toString(),
    });
    tokenData = await tokenRes.json().catch(() => ({}));
  }
  if (!tokenRes.ok || !tokenData.access_token) {
    throw new Error(tokenData?.error_description || tokenData?.error || `OAuth2 token exchange failed (${tokenRes.status})`);
  }

  const meRes = await fetch('https://api.x.com/2/users/me', {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  const meData = await meRes.json().catch(() => ({}));
  const username = meData?.data?.username;
  if (!username) throw new Error('X did not say which account this is. Please try again.');
  const displayName = meData?.data?.name || username;

  await ensureXAccountsLoaded(rootDir);
  const { saved } = upsertXAccount(
    {
      username,
      name: displayName,
      authType: 'oauth2',
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token || '',
    },
    rootDir
  );
  const kept = await syncXAccountToSupabase(saved, rootDir);

  upsertEnvVars(
    {
      X_OAUTH2_ACCESS_TOKEN: tokenData.access_token,
      ...(tokenData.refresh_token ? { X_OAUTH2_REFRESH_TOKEN: tokenData.refresh_token } : {}),
      X_CONNECTED_USERNAME: username,
    },
    rootDir
  );

  return { connected: true, username, kept };
}

async function refreshOAuth2Token(targetAccount = null, rootDir = process.cwd()) {
  const env = loadEnvFile(rootDir);
  const clientId = String(env.X_OAUTH_CLIENT_ID || '').trim().replace(/^["']|["']$/g, '');
  const clientSecret = String(env.X_OAUTH_CLIENT_SECRET || '').trim().replace(/^["']|["']$/g, '');
  // Never another account's token: the reply would go out under the wrong name.
  const refreshToken = targetAccount ? targetAccount.refreshToken : env.X_OAUTH2_REFRESH_TOKEN;
  if (!clientId || !refreshToken) return null;

  const bodyParams = new URLSearchParams({
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
    client_id: clientId,
  });
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (clientSecret) {
    const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
    headers.Authorization = `Basic ${basicAuth}`;
  }

  let res = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers,
    body: bodyParams.toString(),
  });
  let data = await res.json().catch(() => ({}));
  if (!res.ok && clientSecret && String(data?.error_description || data?.error || '').toLowerCase().includes('authorization header')) {
    res = await fetch('https://api.x.com/2/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: bodyParams.toString(),
    });
    data = await res.json().catch(() => ({}));
  }
  if (!res.ok || !data.access_token) return null;

  if (targetAccount?.username) {
    const { saved } = upsertXAccount(
      {
        ...targetAccount,
        accessToken: data.access_token,
        ...(data.refresh_token ? { refreshToken: data.refresh_token } : {}),
      },
      rootDir
    );
    await syncXAccountToSupabase(saved, rootDir);
  }
  if (!targetAccount || sameHandle(env.X_CONNECTED_USERNAME)(targetAccount)) upsertEnvVars(
    {
      X_OAUTH2_ACCESS_TOKEN: data.access_token,
      ...(data.refresh_token ? { X_OAUTH2_REFRESH_TOKEN: data.refresh_token } : {}),
    },
    rootDir
  );
  return data.access_token;
}

function percentEncode(str) {
  return encodeURIComponent(String(str)).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function buildOAuth1Header({
  method,
  url,
  queryParams = {},
  consumerKey,
  consumerSecret,
  accessToken,
  accessTokenSecret,
}) {
  const oauthParams = {
    oauth_consumer_key: consumerKey,
    oauth_nonce: crypto.randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: String(Math.floor(Date.now() / 1000)),
    oauth_token: accessToken,
    oauth_version: '1.0',
  };

  const allParams = { ...queryParams, ...oauthParams };
  const paramString = Object.keys(allParams)
    .sort()
    .map((k) => `${percentEncode(k)}=${percentEncode(allParams[k])}`)
    .join('&');

  const baseString = [
    method.toUpperCase(),
    percentEncode(url),
    percentEncode(paramString),
  ].join('&');

  const signingKey = `${percentEncode(consumerSecret)}&${percentEncode(accessTokenSecret)}`;
  const signature = crypto
    .createHmac('sha1', signingKey)
    .update(baseString)
    .digest('base64');

  const headerParams = { ...oauthParams, oauth_signature: signature };
  return (
    'OAuth ' +
    Object.keys(headerParams)
      .sort()
      .map((k) => `${percentEncode(k)}="${percentEncode(headerParams[k])}"`)
      .join(', ')
  );
}

function upsertEnvVars(updates, rootDir = process.cwd()) {
  const envPath = path.join(rootDir, '.env');
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  const seen = new Set();

  const updatedLines = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) return line;
    const key = trimmed.slice(0, eqIdx).trim();
    if (Object.prototype.hasOwnProperty.call(updates, key)) {
      seen.add(key);
      return `${key}=${updates[key]}`;
    }
    return line;
  });

  for (const [k, v] of Object.entries(updates)) {
    if (!seen.has(k)) {
      updatedLines.push(`${k}=${v}`);
    }
    process.env[k] = v;
  }

  if (!isServerlessRuntime()) {
    fs.writeFileSync(envPath, updatedLines.filter((l, i, arr) => i < arr.length - 1 || l !== '').join('\n') + '\n', 'utf8');
  }
}

export async function verifyAndSaveXUserTokens({
  accessToken,
  accessTokenSecret,
  rootDir = process.cwd(),
}) {
  const env = loadEnvFile(rootDir);
  const consumerKey = env.X_API_CONSUMER_KEY;
  const consumerSecret = env.X_API_CONSUMER_SECRET;

  if (!consumerKey || !consumerSecret) {
    throw new Error('X_API_CONSUMER_KEY and X_API_CONSUMER_SECRET must be set in .env');
  }
  if (!accessToken?.trim() || !accessTokenSecret?.trim()) {
    throw new Error('Both Access Token and Access Token Secret are required.');
  }

  const meUrl = 'https://api.x.com/2/users/me';
  const authHeader = buildOAuth1Header({
    method: 'GET',
    url: meUrl,
    consumerKey,
    consumerSecret,
    accessToken: accessToken.trim(),
    accessTokenSecret: accessTokenSecret.trim(),
  });

  const res = await fetch(meUrl, {
    headers: { Authorization: authHeader },
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload?.data?.username) {
    const detail = payload?.detail || payload?.title || payload?.errors?.[0]?.message || `X auth failed (${res.status})`;
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }

  const username = payload.data.username;
  const displayName = payload.data.name || username;
  await ensureXAccountsLoaded(rootDir);
  const { saved } = upsertXAccount(
    {
      username,
      name: displayName,
      authType: 'oauth1',
      accessToken: accessToken.trim(),
      accessTokenSecret: accessTokenSecret.trim(),
    },
    rootDir
  );
  const kept = await syncXAccountToSupabase(saved, rootDir);
  upsertEnvVars(
    {
      X_API_ACCESS_TOKEN: accessToken.trim(),
      X_API_ACCESS_TOKEN_SECRET: accessTokenSecret.trim(),
      X_CONNECTED_USERNAME: username,
    },
    rootDir
  );

  return {
    connected: true,
    kept,
    username,
    name: displayName,
    id: payload.data.id,
  };
}

export function buildXIntentUrl({ text, inReplyToTweetId }) {
  const params = new URLSearchParams();
  if (inReplyToTweetId && /^\d+$/.test(String(inReplyToTweetId))) {
    params.set('in_reply_to', String(inReplyToTweetId));
  }
  if (text) {
    params.set('text', String(text).trim());
  }
  return `https://x.com/intent/tweet?${params.toString()}`;
}

export async function enforceReplyPolicy({
  text,
  inReplyToTweetId,
  approverUser,
  // The limits below are for X. Other sites only follow the pause.
  pauseOnly = false,
  rootDir = process.cwd(),
}) {
  const cleanText = String(text || '').trim();
  const normalizedText = cleanText.toLowerCase();
  const now = Date.now();

  if (!(await isSupabaseReady(rootDir))) {
    return;
  }

  const [settingsRows, logRows, postRows] = await Promise.all([
    sbRequest('echo_kv_state?key=eq.admin_settings&select=value', { rootDir }).catch(() => []),
    sbRequest('echo_kv_state?key=eq.posted_reply_log&select=value', { rootDir }).catch(() => []),
    inReplyToTweetId && /^\d+$/.test(String(inReplyToTweetId))
      ? sbRequest(`echo_posts?x_post_id=eq.${encodeURIComponent(String(inReplyToTweetId))}&select=id,owner_id,status`, { rootDir }).catch(() => [])
      : Promise.resolve([]),
  ]);

  const adminSettings = (Array.isArray(settingsRows) && settingsRows[0]?.value) || {};
  if (adminSettings.pauseAllPosting === true) {
    const err = new Error('Posting is currently paused by Admin settings.');
    err.status = 403;
    throw err;
  }

  if (pauseOnly) return;

  const targetPost = Array.isArray(postRows) ? postRows[0] : null;
  if (
    targetPost &&
    targetPost.owner_id !== null &&
    targetPost.owner_id !== undefined &&
    approverUser &&
    Number(targetPost.owner_id) === Number(approverUser.id)
  ) {
    const err = new Error('Approval rule: Approver cannot approve and publish their own draft.');
    err.status = 403;
    throw err;
  }

  const replyLog = Array.isArray(logRows?.[0]?.value) ? logRows[0].value : [];
  if (replyLog.some((entry) => String(entry?.normalizedText || '') === normalizedText)) {
    const err = new Error('Approval rule: Duplicate reply text was already posted.');
    err.status = 409;
    throw err;
  }

  const minDelayMinutes = Number(adminSettings.minDelayMinutes || 0);
  if (minDelayMinutes > 0 && replyLog.length > 0) {
    const lastPostedAt = Math.max(...replyLog.map((e) => Number(e?.postedAtMs || 0)));
    const waitMs = minDelayMinutes * 60_000 - (now - lastPostedAt);
    if (waitMs > 0) {
      const err = new Error(
        `Approval rule: Minimum delay of ${minDelayMinutes}m between posts active (${Math.ceil(waitMs / 1000)}s remaining).`
      );
      err.status = 429;
      throw err;
    }
  }

  const dailyLimit = Number(adminSettings.dailyPostLimit || 0);
  if (dailyLimit > 0) {
    const dayAgo = now - 24 * 3600_000;
    const todayCount = replyLog.filter((e) => Number(e?.postedAtMs || 0) >= dayAgo).length;
    if (todayCount >= dailyLimit) {
      const err = new Error(`Approval rule: Daily post cap (${dailyLimit}) reached.`);
      err.status = 429;
      throw err;
    }
  }

  const hourlyLimit = Number(adminSettings.hourlyPostLimit || 0);
  if (hourlyLimit > 0) {
    const hourAgo = now - 3600_000;
    const hourCount = replyLog.filter((e) => Number(e?.postedAtMs || 0) >= hourAgo).length;
    if (hourCount >= hourlyLimit) {
      const err = new Error(`Approval rule: Hourly post cap (${hourlyLimit}) reached.`);
      err.status = 429;
      throw err;
    }
  }
}

export async function recordPostedReplyPolicyLog({
  text,
  inReplyToTweetId,
  approverUser,
  rootDir = process.cwd(),
}) {
  try {
    if (!(await isSupabaseReady(rootDir))) return;
    const rows = await sbRequest('echo_kv_state?key=eq.posted_reply_log&select=value', { rootDir });
    const prev = Array.isArray(rows?.[0]?.value) ? rows[0].value : [];
    const next = [
      ...prev.slice(-199),
      {
        normalizedText: String(text || '').trim().toLowerCase(),
        inReplyToTweetId: String(inReplyToTweetId || ''),
        approverId: approverUser?.id ?? null,
        postedAtMs: Date.now(),
      },
    ];
    await sbRequest('echo_kv_state?on_conflict=key', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: [{ key: 'posted_reply_log', value: next, updated_at: new Date().toISOString() }],
      rootDir,
    });
  } catch {
    // non-fatal
  }
}

export async function postTweetReply({
  text,
  inReplyToTweetId,
  mode = 'reply',
  accountUsername = '',
  rootDir = process.cwd(),
}) {
  await ensureXAccountsLoaded(rootDir);
  const env = loadEnvFile(rootDir);
  const cleanText = String(text || '').trim();
  if (!cleanText) {
    const err = new Error('Tweet text cannot be empty.');
    err.status = 400;
    throw err;
  }

  const accounts = loadXAccountsStore(rootDir);
  const requestedHandle = String(accountUsername || '').replace(/^@/, '').trim().toLowerCase();
  // '@company_official' is only the app's stand-in for "not chosen yet".
  const chosen = requestedHandle && requestedHandle !== 'company_official';
  const targetAccount = chosen ? accounts.find(sameHandle(requestedHandle)) : accounts[0];
  if (chosen && !targetAccount && accounts.length > 0) {
    throw Object.assign(new Error(`@${requestedHandle} is not connected, so nothing was posted. Choose another account.`), { status: 409 });
  }

  const tweetsUrl = 'https://api.x.com/2/tweets';
  const bodyPayload = { text: cleanText };
  if (mode !== 'standalone' && inReplyToTweetId && /^\d+$/.test(String(inReplyToTweetId))) {
    bodyPayload.reply = { in_reply_to_tweet_id: String(inReplyToTweetId) };
  }

  let res;
  if (targetAccount?.authType === 'oauth2' && targetAccount.accessToken) {
    res = await fetch(tweetsUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${targetAccount.accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(bodyPayload),
    });
    if (res.status === 401) {
      let nextToken = await refreshOAuth2Token(targetAccount, rootDir);
      if (!nextToken) {
        const freshAccounts = await ensureXAccountsLoaded(rootDir, true);
        const freshTarget = freshAccounts.find(
          (a) => a.username.toLowerCase() === targetAccount.username.toLowerCase()
        );
        if (freshTarget?.accessToken && freshTarget.accessToken !== targetAccount.accessToken) {
          nextToken = freshTarget.accessToken;
        }
      }
      if (nextToken) {
        res = await fetch(tweetsUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${nextToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(bodyPayload),
        });
      }
    }
  } else if (
    targetAccount?.authType === 'oauth1' &&
    env.X_API_CONSUMER_KEY &&
    env.X_API_CONSUMER_SECRET &&
    targetAccount.accessToken &&
    targetAccount.accessTokenSecret
  ) {
    const authHeader = buildOAuth1Header({
      method: 'POST',
      url: tweetsUrl,
      consumerKey: env.X_API_CONSUMER_KEY,
      consumerSecret: env.X_API_CONSUMER_SECRET,
      accessToken: targetAccount.accessToken,
      accessTokenSecret: targetAccount.accessTokenSecret,
    });
    res = await fetch(tweetsUrl, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(bodyPayload),
    });
  } else {
    const err = new Error(
      'X account is not connected for posting yet. Authorize your company/sub-product X account in Accounts & Team.'
    );
    err.status = 401;
    throw err;
  }

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload?.data?.id) {
    const detail =
      payload?.detail ||
      payload?.title ||
      payload?.errors?.[0]?.message ||
      `X API post failed (${res.status})`;
    const err = new Error(detail);
    err.status = res.status;
    if (/only reply to or quote posts where you are mentioned/i.test(detail)) {
      err.code = 'X_MENTION_REQUIRED';
      err.intentUrl = buildXIntentUrl({ text: cleanText, inReplyToTweetId });
    }
    throw err;
  }

  const newTweetId = payload.data.id;
  const username = targetAccount?.username || env.X_CONNECTED_USERNAME || 'i/web';
  return {
    tweetId: newTweetId,
    text: payload.data.text || cleanText,
    username,
    tweetUrl: `https://x.com/${username}/status/${newTweetId}`,
  };
}

export async function verifyReplyPosted({
  inReplyToTweetId,
  expectedText = '',
  username,
  rootDir = process.cwd(),
}) {
  const env = loadEnvFile(rootDir);
  const handle = (username || env.X_CONNECTED_USERNAME || '').replace(/^@/, '').trim();
  const token = env.X_API_BEARER_TOKEN || env.X_OAUTH2_ACCESS_TOKEN;

  if (!token) {
    const err = new Error('X API token is not configured in .env');
    err.status = 401;
    throw err;
  }
  if (!handle) {
    const err = new Error(
      'Connected X username is unknown. Authorize with X in Accounts & Team first.'
    );
    err.status = 400;
    throw err;
  }

  const query = `from:${handle} is:reply`;
  const params = new URLSearchParams({
    query,
    max_results: '20',
    'tweet.fields': 'referenced_tweets,conversation_id,created_at,text',
  });

  const res = await fetch(
    `https://api.x.com/2/tweets/search/recent?${params.toString()}`,
    { headers: { Authorization: `Bearer ${token}` } }
  );
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    const detail = payload?.detail || payload?.title || `X verification failed (${res.status})`;
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }

  const tweets = Array.isArray(payload.data) ? payload.data : [];
  const normExpected = String(expectedText || '').trim().toLowerCase().slice(0, 40);

  const match = tweets.find((t) => {
    const refs = Array.isArray(t.referenced_tweets) ? t.referenced_tweets : [];
    const repliedToTarget =
      inReplyToTweetId &&
      refs.some((r) => r.type === 'replied_to' && String(r.id) === String(inReplyToTweetId));
    if (repliedToTarget) return true;
    if (inReplyToTweetId && String(t.conversation_id) === String(inReplyToTweetId)) return true;
    if (normExpected && String(t.text || '').toLowerCase().includes(normExpected)) return true;
    return false;
  });

  if (!match) {
    return {
      verified: false,
      username: handle,
      reason: `No reply found on @${handle} for this post yet.`,
    };
  }

  return {
    verified: true,
    username: handle,
    tweetId: match.id,
    tweetUrl: `https://x.com/${handle}/status/${match.id}`,
    text: match.text,
  };
}

const verifyRepliesInMemory = new Map();

export async function verifyRepliesBatch({ items = [], username, rootDir = process.cwd() }) {
  const env = loadEnvFile(rootDir);
  const handle = (username || env.X_CONNECTED_USERNAME || '').replace(/^@/, '').trim().toLowerCase();
  const token = cleanEnvToken(env.X_API_BEARER_TOKEN || env.X_OAUTH2_ACCESS_TOKEN);
  if (!token || !handle || !Array.isArray(items) || items.length === 0) {
    return { username: handle || null, results: [], readCount: 0 };
  }
  const now = Date.now();
  const key = `verify:${handle}`;
  const memoryKey = `${rootDir}:${key}`;
  const stateKey = `xverify:${handle}`;
  const { getDb, getState, setState } = await import('./engine/db.mjs');
  const { gatewaySearch, isOldCursorError } = await import('./engine/xgateway.mjs');
  let db = null;
  let previous = verifyRepliesInMemory.get(memoryKey) || {};
  try {
    db = await getDb(rootDir);
    previous = await getState(db, stateKey, previous);
  } catch {
    db = null;
    // Verification remains usable if the engine DB is unavailable on Vercel.
  }
  const opened = items.map((item) => new Date(item.handoffOpenedAt).getTime()).filter(Number.isFinite);
  const oldest = opened.length ? Math.min(...opened) : now - 30 * 60_000;
  const startTime = Math.min(now - 10_000, Math.max(now - 30 * 60_000, oldest) - 2 * 60_000);
  let result = { tweets: [], users: [], cached: true };
  if (db) {
    result = await gatewaySearch({ key, query: `from:${handle} is:reply`, maxResults: 30,
      bearerToken: token, category: 'ops', note: 'hand-off verification', startTime }, rootDir);
  } else if (!previous.at || now - previous.at >= 60_000) {
    const args = { bearerToken: token, searchQuery: `from:${handle} is:reply`, maxResults: 30,
      sortOrder: 'recency', sinceId: previous.sinceId || '', startTime };
    verifyRepliesInMemory.set(memoryKey, { ...previous, at: now });
    try {
      result = await runXSearch(args);
    } catch (err) {
      if (!args.sinceId || !isOldCursorError(err)) throw err;
      result = await runXSearch({ ...args, sinceId: '' });
    }
    await recordDailySpendAsync(result.tweets.length, rootDir);
  }
  const byId = new Map((previous.tweets || []).filter((t) =>
    new Date(t.created_at).getTime() >= now - 32 * 60_000).map((t) => [t.id, t]));
  for (const tweet of result.tweets) byId.set(tweet.id, tweet);
  const tweets = [...byId.values()];
  const next = { tweets, at: result.cached ? previous.at : now,
    sinceId: maxTweetId(previous.sinceId, result.newestId) };
  verifyRepliesInMemory.set(memoryKey, next);
  if (db && !result.cached) {
    try { await setState(db, stateKey, next); } catch { /* keep the memory copy */ }
  }

  const results = items.map((item) => {
    const normExpected = String(item.expectedText || '').trim().toLowerCase().slice(0, 40);
    const match = tweets.find((t) => {
      const refs = Array.isArray(t.referenced_tweets) ? t.referenced_tweets : [];
      const repliedToTarget =
        item.inReplyToTweetId &&
        refs.some((r) => r.type === 'replied_to' && String(r.id) === String(item.inReplyToTweetId));
      if (repliedToTarget) return true;
      if (item.inReplyToTweetId && String(t.conversation_id) === String(item.inReplyToTweetId)) return true;
      if (normExpected && String(t.text || '').toLowerCase().includes(normExpected)) return true;
      return false;
    });

    if (!match) {
      return { id: item.id, verified: false };
    }
    return {
      id: item.id,
      verified: true,
      tweetId: match.id,
      tweetUrl: `https://x.com/${handle}/status/${match.id}`,
      text: match.text,
    };
  });

  return { username: handle, results, readCount: result.tweets.length };
}

export const REGION_WOEIDS = {
  US: { woeid: 23424977, label: 'United States' },
  IN: { woeid: 23424848, label: 'India' },
  GB: { woeid: 23424975, label: 'United Kingdom' },
  GLOBAL: { woeid: 1, label: 'Worldwide' },
};

export async function fetchRegionalTrends({
  region = 'US',
  trendQuery = '',
  maxResults = 15,
  existingUrls = [],
  rootDir = process.cwd(),
} = {}) {
  const env = loadEnvFile(rootDir);
  const bearerToken = cleanEnvToken(env.X_API_BEARER_TOKEN);
  if (!bearerToken) {
    throw new Error('X_API_BEARER_TOKEN is not configured in .env');
  }

  const budgetBefore = await getBudgetStatusAsync(rootDir);
  if (budgetBefore.todaySpendUsd >= DAILY_BUDGET_USD) {
    const err = new Error(
      `Daily $${DAILY_BUDGET_USD} budget cap reached ($${budgetBefore.todaySpendUsd.toFixed(2)} used today). Fetching paused until tomorrow UTC.`
    );
    err.status = 429;
    throw err;
  }
  if (budgetBefore.twoDaySpendUsd >= TWO_DAY_BUDGET_USD) {
    const err = new Error(
      `2-day $${TWO_DAY_BUDGET_USD} budget cap reached ($${budgetBefore.twoDaySpendUsd.toFixed(2)} used). Fetching paused.`
    );
    err.status = 429;
    throw err;
  }

  const regionInfo = REGION_WOEIDS[region] || REGION_WOEIDS.US;
  const trendsRes = await fetch(
    `https://api.x.com/2/trends/by/woeid/${regionInfo.woeid}`,
    { headers: { Authorization: `Bearer ${bearerToken}` } }
  );
  const trendsPayload = await trendsRes.json().catch(() => ({}));
  if (!trendsRes.ok) {
    const detail =
      trendsPayload?.detail || trendsPayload?.title || `X Trends error (${trendsRes.status})`;
    const err = new Error(detail);
    err.status = trendsRes.status;
    throw err;
  }

  const trends = (Array.isArray(trendsPayload.data) ? trendsPayload.data : []).map((t, i) => ({
    rank: i + 1,
    name: t.trend_name,
    tweetCount: t.tweet_count ?? null,
  }));

  // Build a search query for either the clicked trend or the top 3 trends in that region
  const topTerms = trendQuery.trim()
    ? [trendQuery.trim()]
    : trends
        .slice(0, 3)
        .map((t) => t.name)
        .filter(Boolean);

  let posts = [];
  let readCount = 0;
  let queryUsed = '';

  if (topTerms.length > 0) {
    const quoted = topTerms.map((term) =>
      term.startsWith('#') || term.startsWith('$') ? term : `"${term.replace(/"/g, '')}"`
    );
    queryUsed = `(${quoted.join(' OR ')}) -is:retweet -is:reply lang:en`;
    const searchRes = await runXSearch({
      bearerToken,
      searchQuery: queryUsed,
      maxResults: Math.min(25, Number(maxResults) || 15),
      sortOrder: 'relevancy',
    });
    readCount = searchRes.tweets.length;
    const existingSet = new Set(existingUrls.map((u) => u.toLowerCase()));
    const now = Date.now();
    posts = mapTweets({
      tweets: searchRes.tweets,
      users: searchRes.users,
      source: 'Keyword Search',
      priority: 'Normal',
      topic: 'AI & data',
      existingSet,
      now,
    }).map((p) => ({
      ...p,
      region,
      trendTopic: trendQuery.trim() || topTerms[0],
      why: `${regionInfo.label} Trending (${trendQuery.trim() || topTerms.join(', ')}) · ${p.likes.toLocaleString()} likes, ${p.views.toLocaleString()} views.`,
    }));
    posts.sort((a, b) => engagementRank(b) - engagementRank(a));
  }

  return {
    region,
    regionLabel: regionInfo.label,
    trends,
    posts,
    meta: {
      fetchedCount: readCount,
      readCostUsd: Number((readCount * 0.005).toFixed(3)),
      queryUsed,
      fetchedAt: new Date().toISOString(),
    },
  };
}

export async function fetchXApiUsage({ days = 30, rootDir = process.cwd() } = {}) {
  const env = loadEnvFile(rootDir);
  const bearerToken = cleanEnvToken(env.X_API_BEARER_TOKEN);
  if (!bearerToken) {
    throw new Error('X_API_BEARER_TOKEN is not configured in .env');
  }

  const budgetBefore = await getBudgetStatusAsync(rootDir);
  if (budgetBefore.todaySpendUsd >= DAILY_BUDGET_USD) {
    const err = new Error(
      `Daily $${DAILY_BUDGET_USD} budget cap reached ($${budgetBefore.todaySpendUsd.toFixed(2)} used today). Fetching paused until tomorrow UTC.`
    );
    err.status = 429;
    throw err;
  }
  if (budgetBefore.twoDaySpendUsd >= TWO_DAY_BUDGET_USD) {
    const err = new Error(
      `2-day $${TWO_DAY_BUDGET_USD} budget cap reached ($${budgetBefore.twoDaySpendUsd.toFixed(2)} used). Fetching paused.`
    );
    err.status = 429;
    throw err;
  }

  const clampedDays = Math.max(1, Math.min(90, Number(days) || 30));
  const res = await fetch(
    `https://api.x.com/2/usage/tweets?days=${clampedDays}&usage.fields=daily_project_usage,daily_client_app_usage`,
    { headers: { Authorization: `Bearer ${bearerToken}` } }
  );
  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload?.data) {
    const detail = payload?.detail || payload?.title || `X Usage API error (${res.status})`;
    const err = new Error(detail);
    err.status = res.status;
    throw err;
  }

  const d = payload.data;
  const projectUsage = Number(d.project_usage || 0);
  const projectCap = Number(d.project_cap || 0);
  const capResetDay = Number(d.cap_reset_day || 1);
  const rawDaily = Array.isArray(d.daily_project_usage?.usage)
    ? d.daily_project_usage.usage
    : [];

  const dailyUsage = rawDaily
    .map((item) => {
      const reads = Number(item.usage || 0);
      const dt = new Date(item.date);
      const label = Number.isNaN(dt.getTime())
        ? String(item.date).slice(0, 10)
        : dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
      return {
        date: item.date,
        label,
        reads,
        estimatedCostUsd: Number((reads * 0.005).toFixed(3)),
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    projectId: d.project_id || null,
    projectUsage,
    projectCap,
    capResetDay,
    estimatedSpendUsd: Number((projectUsage * 0.005).toFixed(2)),
    dailyUsage,
    fetchedAt: new Date().toISOString(),
  };
}

function maxTweetId(a, b) {
  if (!a) return b || null;
  if (!b) return a || null;
  try {
    return BigInt(a) >= BigInt(b) ? a : b;
  } catch {
    return a > b ? a : b;
  }
}

export const MIN_POST_VIEWS = 3000;
const READ_COST_USD = 0.005;
/**
 * The X read plan: 4 days at $37.50 a day (7,500 post reads at $0.005).
 * Every reader shares this daily cap: the app's fetches, the scheduled
 * Hey Open fetch and the engine worker (via the shared ledger).
 */
export const READ_PLAN = Object.freeze({
  name: '4-Day Plan',
  days: 4,
  dailyReads: 7500,
  dailyUsd: 37.5,
  totalUsd: 150,
});
export const DAILY_BUDGET_USD = READ_PLAN.dailyUsd;
export const TWO_DAY_BUDGET_USD = READ_PLAN.dailyUsd * 2;
const UTC_SLOT_MS = 30 * 60 * 1000;
let lastUtcSlotInMemory = 0;

function getDailySpendPath(rootDir = process.cwd()) {
  return path.join(getRuntimeDataDir(rootDir), 'daily-spend.json');
}

function summarizeByDateBudget(byDate = {}) {
  const todayKey = new Date().toISOString().slice(0, 10);
  const yesterdayKey = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const todaySpendUsd = Number((byDate[todayKey]?.spendUsd || 0).toFixed(3));
  const yesterdaySpendUsd = Number((byDate[yesterdayKey]?.spendUsd || 0).toFixed(3));
  const twoDaySpendUsd = Number((todaySpendUsd + yesterdaySpendUsd).toFixed(3));

  return {
    todayKey,
    todaySpendUsd,
    todayReads: byDate[todayKey]?.reads || 0,
    yesterdaySpendUsd,
    twoDaySpendUsd,
    dailyLimitUsd: DAILY_BUDGET_USD,
    twoDayLimitUsd: TWO_DAY_BUDGET_USD,
    remainingTodayUsd: Math.max(0, Number((DAILY_BUDGET_USD - todaySpendUsd).toFixed(3))),
    remainingTwoDayUsd: Math.max(0, Number((TWO_DAY_BUDGET_USD - twoDaySpendUsd).toFixed(3))),
  };
}

function readLocalDailySpend(rootDir = process.cwd()) {
  const spendPath = getDailySpendPath(rootDir);
  if (!fs.existsSync(spendPath)) return {};
  try {
    return JSON.parse(fs.readFileSync(spendPath, 'utf8')) || {};
  } catch {
    return {};
  }
}

export function getBudgetStatus(rootDir = process.cwd()) {
  return summarizeByDateBudget(readLocalDailySpend(rootDir));
}

export async function getBudgetStatusAsync(rootDir = process.cwd()) {
  const local = readLocalDailySpend(rootDir);
  let merged = { ...local };
  try {
    if (await isSupabaseReady(rootDir)) {
      const rows = await sbRequest('echo_kv_state?key=eq.daily_spend_ledger&select=value', { rootDir });
      const remote = (Array.isArray(rows) && rows[0]?.value) || {};
      for (const [dateKey, entry] of Object.entries(remote)) {
        const localReads = Number(merged[dateKey]?.reads || 0);
        const remoteReads = Number(entry?.reads || 0);
        if (remoteReads > localReads) {
          merged[dateKey] = {
            reads: remoteReads,
            spendUsd: Number((remoteReads * READ_COST_USD).toFixed(3)),
          };
        }
      }
    }
  } catch {
    // non-fatal
  }
  return summarizeByDateBudget(merged);
}

export async function recordDailySpendAsync(reads, rootDir = process.cwd()) {
  const spendPath = getDailySpendPath(rootDir);
  const current = await getBudgetStatusAsync(rootDir);
  const byDate = readLocalDailySpend(rootDir);
  const todayKey = current.todayKey;
  const baseReads = Math.max(Number(byDate[todayKey]?.reads || 0), Number(current.todayReads || 0));
  const nextReads = baseReads + reads;
  const nextSpend = Number((nextReads * READ_COST_USD).toFixed(3));
  byDate[todayKey] = { reads: nextReads, spendUsd: nextSpend };

  const keys = Object.keys(byDate).sort().slice(-14);
  const trimmed = Object.fromEntries(keys.map((k) => [k, byDate[k]]));
  fs.mkdirSync(path.dirname(spendPath), { recursive: true });
  fs.writeFileSync(spendPath, JSON.stringify(trimmed, null, 2), 'utf8');

  try {
    if (await isSupabaseReady(rootDir)) {
      await sbRequest('echo_kv_state?on_conflict=key', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates',
        body: [
          {
            key: 'daily_spend_ledger',
            value: trimmed,
            updated_at: new Date().toISOString(),
          },
        ],
        rootDir,
      });
    }
  } catch {
    // non-fatal
  }
  return summarizeByDateBudget(trimmed);
}

export async function fetchViralPosts({
  topic = 'All',
  query = '',
  maxResults = 15,
  existingUrls = [],
  watchlistHandles = DEFAULT_WATCHLIST_HANDLES,
  includeWatchlist = true,
  watchlistSinceId = '',
  keywordSinceId = '',
  force = false,
  // How far back keyword search looks when there is no cursor yet. Hey Open topics default to 4 hours.
  hoursBack,
  // Most posts this fetch may buy (default X_FETCH_MAX_READS, else 2000 = $10.00).
  maxReads,
  // Engine ledger category the reads are filed under ('digest' for the scheduled fetch).
  ledgerCategory = 'discovery',
  rootDir = process.cwd(),
} = {}) {
  const windowHours = Number(hoursBack) > 0 ? Number(hoursBack) : isHeyOpenTopic(topic) ? HEYOPEN_HOURS_BACK : 24;
  const env = loadEnvFile(rootDir);
  const bearerToken = cleanEnvToken(env.X_API_BEARER_TOKEN);
  if (!bearerToken) {
    throw new Error('X_API_BEARER_TOKEN is not configured in .env');
  }

  const budgetBefore = await getBudgetStatusAsync(rootDir);
  if (budgetBefore.todaySpendUsd >= DAILY_BUDGET_USD) {
    const err = new Error(
      `Daily $${DAILY_BUDGET_USD} budget cap reached ($${budgetBefore.todaySpendUsd.toFixed(2)} used today). Fetching paused until tomorrow UTC.`
    );
    err.status = 429;
    throw err;
  }
  if (budgetBefore.twoDaySpendUsd >= TWO_DAY_BUDGET_USD) {
    const err = new Error(
      `2-day $${TWO_DAY_BUDGET_USD} budget cap reached ($${budgetBefore.twoDaySpendUsd.toFixed(2)} used). Fetching paused.`
    );
    err.status = 429;
    throw err;
  }

  const startedAt = Date.now();
  const now = startedAt;
  const currentUtcSlot = Math.floor(now / UTC_SLOT_MS);
  const nextUtcFetchAtMs = (currentUtcSlot + 1) * UTC_SLOT_MS;

  // Enforce one shared fetch per 30-minute UTC window across all browsers/users (unless Admin manually triggers)
  if (!query && !force) {
    let alreadyFetchedSlot = lastUtcSlotInMemory >= currentUtcSlot;
    let existingCursors = {};
    try {
      if (await isSupabaseReady(rootDir)) {
        const kvRows = await sbRequest('echo_kv_state?key=eq.sync_cursors&select=value', { rootDir });
        existingCursors = (Array.isArray(kvRows) && kvRows[0]?.value) || {};
        if (Number(existingCursors.lastUtcSlot || 0) >= currentUtcSlot) {
          alreadyFetchedSlot = true;
        }
      }
    } catch {
      // ignore Supabase read error and use memory guard
    }

    if (alreadyFetchedSlot) {
      return {
        posts: [],
        meta: {
          skipped: true,
          fetchedCount: 0,
          duplicatesInFetch: 0,
          addedCount: 0,
          watchlistCount: 0,
          keywordCount: 0,
          readCostUsd: 0,
          durationMs: 0,
          dailyBudget: budgetBefore,
          mode: watchlistSinceId || keywordSinceId ? 'since_id' : '24h_window',
          nextWatchlistSinceId: watchlistSinceId || null,
          nextKeywordSinceId: keywordSinceId || null,
          nextFetchAtMs: nextUtcFetchAtMs,
          queryUsed: 'skipped_utc_slot',
          fetchedAt: new Date(now).toISOString(),
        },
      };
    }

    lastUtcSlotInMemory = currentUtcSlot;
    try {
      if (await isSupabaseReady(rootDir)) {
        await sbRequest('echo_kv_state?on_conflict=key', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates',
          body: [
            {
              key: 'sync_cursors',
              value: {
                ...existingCursors,
                lastUtcSlot: currentUtcSlot,
                lastFetchedAtMs: now,
              },
              updated_at: new Date(now).toISOString(),
            },
          ],
          rootDir,
        });
      }
    } catch {
      // non-fatal
    }
  }
  const syncCursors = await loadSyncCursors(rootDir);
  const cursorUpdates = {};
  const { isOldCursorError, recordResult } = await import('./engine/xgateway.mjs');
  const seenInFetch = new Set();
  let duplicatesInFetch = 0;
  const uniqueTweets = (tweets) => tweets.filter((t) => {
    const id = String(t.id);
    if (seenInFetch.has(id)) { duplicatesInFetch += 1; return false; }
    seenInFetch.add(id);
    return true;
  });
  const existingSet = new Set(existingUrls.map((u) => u.toLowerCase()));
  let totalReadCount = 0;
  const allPosts = [];
  const rawArchiveItems = [];
  const queriesUsed = [];
  const filteredOut = {};
  const queryErrors = [];
  let nextWatchlistSinceId = watchlistSinceId || null;
  let nextKeywordSinceId = keywordSinceId || null;

  // 1. High-Priority Watchlist Influencers (chunked under 512-char X query limit)
  const cleanHandles = (watchlistHandles || [])
    .map((h) => h.replace(/^@/, '').trim())
    .filter(Boolean)
    .slice(0, 20);

  if (includeWatchlist && cleanHandles.length > 0) {
    for (let i = 0; i < cleanHandles.length; i += 10) {
      const chunk = cleanHandles.slice(i, i + 10);
      const fromClauses = chunk.map((h) => `from:${h}`).join(' OR ');
      const watchlistQuery = `(${fromClauses}) -is:retweet -is:reply`;
      queriesUsed.push(watchlistQuery);

      const wlRes = await runXSearch({
        bearerToken,
        searchQuery: watchlistQuery,
        maxResults: Math.min(50, Math.max(25, Number(maxResults) || 30)),
        sortOrder: 'recency',
        sinceId: watchlistSinceId,
      });
      totalReadCount += wlRes.tweets.length;
      await recordDailySpendAsync(wlRes.tweets.length, rootDir);
      try {
        await recordResult({ tweets: wlRes.tweets, category: 'watchlist', endpoint: 'search/recent',
          note: 'app watchlist fetch', shared: false }, rootDir);
      } catch {
        // The app can run without the engine database.
      }
      for (const t of wlRes.tweets) {
        rawArchiveItems.push({
          id: t.id,
          source: 'Watchlist',
          created_at: t.created_at,
          text: t.text,
          metrics: t.public_metrics,
        });
      }
      if (wlRes.newestId) {
        nextWatchlistSinceId = maxTweetId(nextWatchlistSinceId, wlRes.newestId);
      }
      const wlMapped = mapTweets({
        tweets: uniqueTweets(wlRes.tweets),
        users: wlRes.users,
        source: 'Watchlist',
        priority: 'High',
        topic,
        existingSet,
        now,
        stats: filteredOut,
      });
      allPosts.push(...wlMapped);
    }
  }

  // 2. Merge topic groups to reduce overlapping paid searches.
  const trimmedQ = query.trim();
  const hasOperators = /\b(OR|AND)\b|from:|"|\(/.test(trimmedQ);
  const keywordTopicItems = trimmedQ
    ? [
        {
          topicName: topic || 'All',
          query: `${
            hasOperators ? trimmedQ : `("${trimmedQ}" OR (${trimmedQ}))`
          } -is:retweet -is:reply lang:en`,
        },
      ]
    : topic === 'All'
    ? buildMergedTopicQueries().map((query) => ({ topicName: 'All', query }))
    : topic === HEYOPEN_ALL_TOPIC
    ? buildMergedTopicQueries(HEYOPEN_TOPICS).map((query) => ({ topicName: HEYOPEN_ALL_TOPIC, query }))
    : [{ topicName: topic, query: TOPIC_QUERIES[topic] || TOPIC_QUERIES.All }];

  const remainingBudgetReads = Math.floor(
    Math.min(budgetBefore.remainingTodayUsd, budgetBefore.remainingTwoDayUsd) / READ_COST_USD
  );
  if (remainingBudgetReads < 10) {
    const err = new Error(
      `Daily $${DAILY_BUDGET_USD} budget cap reached ($${budgetBefore.todaySpendUsd.toFixed(2)} used today). Fetching paused until tomorrow UTC.`
    );
    err.status = 429;
    throw err;
  }

  const configuredCap = Number(maxReads ?? env.X_FETCH_MAX_READS ?? 2000);
  const fetchCap = Number.isFinite(configuredCap) ? Math.max(0, Math.floor(configuredCap)) : 2000;
  const keywordReadCap = Math.max(0, Math.min(fetchCap - totalReadCount, remainingBudgetReads - totalReadCount));
  const activeTopicItems = keywordTopicItems.slice(0, Math.floor(keywordReadCap / 10));
  const perQueryBudget = Math.floor(keywordReadCap / Math.max(1, activeTopicItems.length));
  const perQueryMax = Math.min(100, Math.max(10, Number(maxResults) || 100), perQueryBudget);
  for (const item of activeTopicItems) {
    queriesUsed.push(item.query);
    const key = queryKey(item.query);
    const args = { bearerToken, searchQuery: item.query, maxResults: perQueryMax, sortOrder: 'relevancy',
      hoursBack: windowHours, sinceId: syncCursors.keywordCursors[key] || (trimmedQ ? keywordSinceId : '') };
    let kwRes;
    try {
      try {
        kwRes = await runXSearch(args);
      } catch (err) {
        if (!args.sinceId || !isOldCursorError(err)) throw err;
        args.sinceId = '';
        kwRes = await runXSearch(args);
      }
      // Larger budgets (the scheduled fetch) page further into busy queries, up to their share.
      let pages = 1;
      while (kwRes.nextToken && pages < MAX_KEYWORD_PAGES && kwRes.tweets.length + 10 <= perQueryBudget) {
        const more = await runXSearch({ ...args, nextToken: kwRes.nextToken,
          maxResults: Math.min(100, perQueryBudget - kwRes.tweets.length) });
        pages += 1;
        kwRes = { ...more, tweets: [...kwRes.tweets, ...more.tweets], users: [...kwRes.users, ...more.users],
          newestId: maxTweetId(kwRes.newestId, more.newestId) };
      }
    } catch (err) {
      // One rejected query (e.g. an operator the X plan lacks) must not sink the whole fetch.
      if (err?.status !== 400 || activeTopicItems.length < 2) throw err;
      queryErrors.push({ query: item.query, error: err.message });
      continue;
    }
    totalReadCount += kwRes.tweets.length;
    // Charge each successful read even if a later query fails.
    await recordDailySpendAsync(kwRes.tweets.length, rootDir);
    try {
      await recordResult({ tweets: kwRes.tweets, category: ledgerCategory, endpoint: 'search/recent',
        note: ledgerCategory === 'digest' ? 'scheduled Hey Open fetch' : 'app topic fetch', shared: false }, rootDir);
    } catch {
      // The app also works when the engine database is not configured.
    }
    for (const t of kwRes.tweets) {
      rawArchiveItems.push({ id: t.id, source: item.topicName || topic, created_at: t.created_at,
        text: t.text, metrics: t.public_metrics });
    }
    if (kwRes.newestId) {
      cursorUpdates[key] = kwRes.newestId;
      if (trimmedQ) nextKeywordSinceId = maxTweetId(nextKeywordSinceId, kwRes.newestId);
      await saveKeywordCursors(cursorUpdates, rootDir);
    }
    const kwMapped = mapTweets({ tweets: uniqueTweets(kwRes.tweets), users: kwRes.users,
      source: 'Keyword Search', priority: 'Normal', topic: item.topicName || topic, existingSet, now, stats: filteredOut });
    allPosts.push(...kwMapped);
  }

  // Sort: High-Priority Watchlist first, then engagement boosted by Hey Open relevance
  allPosts.sort((a, b) => {
    const aPri = a.priority === 'High' || a.source === 'Watchlist' ? 1 : 0;
    const bPri = b.priority === 'High' || b.source === 'Watchlist' ? 1 : 0;
    if (aPri !== bPri) return bPri - aPri;
    return relevanceRank(b) - relevanceRank(a);
  });
  const themeCounts = {};
  for (const p of allPosts) for (const t of p.heyOpenThemes || []) themeCounts[t] = (themeCounts[t] || 0) + 1;

  const durationMs = Date.now() - startedAt;
  const budgetAfter = await getBudgetStatusAsync(rootDir);

  // Archive raw X API JSON responses (lightweight ~1KB/tweet) so every paid read is preserved
  if (rawArchiveItems.length > 0) {
    try {
      if (!isServerlessRuntime()) {
        const archivePath = path.join(getRuntimeDataDir(rootDir), 'raw-x-archive.jsonl');
        const lines = rawArchiveItems.map((item) => JSON.stringify(item)).join('\n') + '\n';
        fs.appendFileSync(archivePath, lines, 'utf8');
      }
      if (await isSupabaseReady(rootDir)) {
        const existingRows = await sbRequest('echo_kv_state?key=eq.raw_x_archive&select=value', { rootDir });
        const prevItems = Array.isArray(existingRows?.[0]?.value) ? existingRows[0].value : [];
        const seenIds = new Set(prevItems.map((x) => x.id));
        const merged = [...rawArchiveItems.filter((x) => !seenIds.has(x.id)), ...prevItems].slice(0, 500);
        await sbRequest('echo_kv_state?on_conflict=key', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates',
          body: [{ key: 'raw_x_archive', value: merged, updated_at: new Date().toISOString() }],
          rootDir,
        });
      }
    } catch {
      // non-fatal archive write
    }
  }

  return {
    posts: allPosts,
    meta: {
      fetchedCount: totalReadCount,
      duplicatesInFetch,
      addedCount: allPosts.length,
      watchlistCount: allPosts.filter((p) => p.source === 'Watchlist').length,
      keywordCount: allPosts.filter((p) => p.source === 'Keyword Search').length,
      // Why fetched posts were left out (spam, bots, low engagement, explicit media...).
      filteredOut,
      // How many kept posts fall in each Hey Open theme.
      heyOpenThemeCounts: themeCounts,
      queryErrors,
      windowHours,
      readCostUsd: Number((totalReadCount * 0.005).toFixed(3)),
      durationMs,
      dailyBudget: budgetAfter,
      mode: watchlistSinceId || keywordSinceId || Object.keys(syncCursors.keywordCursors).length ? 'since_id' : '24h_window',
      nextWatchlistSinceId,
      nextKeywordSinceId,
      nextFetchAtMs: nextUtcFetchAtMs,
      queryUsed: queriesUsed.join(' | '),
      fetchedAt: new Date(now).toISOString(),
    },
  };
}
