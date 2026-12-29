// Hey Open (@heyopenai) search parameters, post filters and reply guardrails.
//
// One place for the Hey Open brief: which AI conversations on X matter to
// Hey Open, which competitors to watch, how to keep spam and explicit media
// out, and the hard rules every suggested reply must follow. xApi.mjs uses the themes to search and rank; the reply writer
// uses the rules and guards. No imports, so both sides can load it.

export const BRAND_HANDLE = 'heyopenai';

/** Competitor accounts (checked against X in the Dec 2026 keyword research). */
export const COMPETITORS = [
  { name: 'Venice', handles: ['VeniceAI', 'ErikVoorhees'], domains: ['venice.ai'], status: 'active, ~17 posts/week' },
  { name: 'Genspark', handles: ['genspark_ai'], domains: ['genspark.ai'], status: 'active; Genspark Router launched 2 Dec 2026' },
  { name: 'ChatOn', handles: ['chaton_app'], domains: ['chaton.ai'], status: 'about 1 post/week' },
  { name: 'Nova', handles: ['getnovaapp'], domains: ['novaapp.ai'], status: 'dormant since Dec 2024' },
  { name: 'Parrot AI', handles: [], domains: ['tryparrotai.com'], status: 'looks abandoned' },
  { name: 'AI Genie', handles: [], domains: [], status: 'no account found' },
];

export const COMPETITOR_HANDLES = COMPETITORS.flatMap((c) => c.handles);

const COMPETITOR_HANDLE_SET = new Set(COMPETITOR_HANDLES.map((h) => h.toLowerCase()));

// Porn promotion, giveaways and shilling, kept out at the query level where it is cheap.
const PROMO_EXCLUSIONS = '-onlyfans -fansly -"link in bio" -"dm me" -giveaway -airdrop';

/**
 * Search themes. `query` is the term group (no suffix); the shared suffix
 * (-is:retweet -is:reply lang:en) is added by xApi.mjs. `inAll: false` themes
 * are already covered by the general AI topic queries, so the merged "All"
 * search skips them to avoid paying twice for the same posts.
 * `weight` ranks posts (higher = closer to what Hey Open wants to own).
 * `minFollowers` / `minLikes` are post-fetch filters for noisy themes.
 */
export const HEYOPEN_THEMES = [
  {
    name: 'Hey Open: Model routing',
    short: 'routing',
    weight: 3,
    query: '("model router" OR "AI router" OR "one API key" OR "all AI models in one place" OR "200+ models" OR "100+ models" OR "switching between AI tools" OR "juggling AI subscriptions" OR "too many AI subscriptions" OR "which model should I use" OR "pick the right model" OR "multi-model" OR "multimodal AI")',
    match: /(model router|ai router|one api key|all (the )?ai models in one|\b[123]00\+ models|switching between ai|juggling ai|too many ai subscriptions|which (ai )?model should i use|pick the right model|multi-?model|multimodal ai|genspark router)/,
  },
  {
    name: 'Hey Open: Unified memory',
    short: 'memory',
    weight: 3,
    query: '("AI memory" OR "shared memory across models" OR "memory across models" OR "context across AI tools" OR "second brain AI" OR "re-explaining context" OR "portable memory" OR ("lose context" AI) OR ("switch models" context))',
    match: /(ai memory|memory across|shared memory|context across|second brain|re-?explain(ing)? (my |the )?context|portable (memory|context)|lose (my |your |all )?context|switch(ing)? models?.{0,40}context)/,
  },
  {
    name: 'Hey Open: Private AI',
    short: 'privacy',
    weight: 2.5,
    query: '("private AI" OR "privacy-first AI" OR "AI privacy" OR "anonymous AI" OR "no logs AI" OR "private inference" OR "confidential AI" OR "zero data retention" OR "verifiable inference" OR (TEE (AI OR LLM OR inference)))',
    match: /(private ai|privacy-first|ai privacy|anonymous ai|no[- ]logs|private inference|confidential (ai|computing|inference)|zero data retention|verifiable inference|\btees?\b|secure enclave)/,
  },
  {
    name: 'Hey Open: Uncensored AI',
    short: 'uncensored',
    weight: 2,
    minFollowers: 1000,
    minLikes: 15,
    query: `(("uncensored AI" OR "unrestricted AI" OR "uncensored LLM" OR "AI censorship" OR "AI guardrails" OR "AI free speech" OR abliterated OR decensored) ${PROMO_EXCLUSIONS} -nsfw -porn)`,
    match: /(uncensored|unrestricted ai|ai censorship|guardrails|free speech|abliterat|decensor)/,
  },
  {
    // The discussion only: media is excluded in the query and again after fetching.
    name: 'Hey Open: NSFW AI (topic)',
    short: 'nsfw',
    weight: 1,
    minFollowers: 5000,
    minLikes: 25,
    query: `(("NSFW AI" OR "AI NSFW" OR "adult AI" OR "AI adult content" OR "uncensored image model" OR "uncensored video model") -has:media ${PROMO_EXCLUSIONS})`,
    match: /(nsfw|adult (ai|content)|uncensored (image|video) model)/,
  },
  {
    name: 'Hey Open: Open models',
    short: 'open source',
    weight: 1.5,
    inAll: false,
    query: '("open-weight" OR "open weights" OR "open source model" OR "open models" OR DeepSeek OR Qwen OR GLM OR Kimi)',
    match: /(open[- ]weights?|open[- ]source (ai|model|llm)|open models|deepseek|qwen|\bglm\b|kimi)/,
  },
  {
    name: 'Hey Open: Pay per use & crypto payments',
    short: 'payments',
    weight: 1.5,
    query: '("pay per use AI" OR "pay-per-use AI" OR "pay as you go AI" OR ("pay with crypto" AI) OR ("stablecoin" "AI payments") OR "agent payments" OR (x402 AI))',
    match: /(pay[- ]per[- ]use|pay[- ]as[- ]you[- ]go|pay with crypto|stablecoin|x402|agent payments)/,
  },
  {
    name: 'Hey Open: Solopreneurs & small business',
    short: 'audience',
    weight: 2,
    query: '("AI for solopreneurs" OR "AI tools for small business" OR "side hustle AI" OR ("AI tools" solopreneur) OR ("AI tools" "small business") OR ("AI" "non-technical founder"))',
    match: /(solopreneur|small business|side hustle|non-?technical founder)/,
  },
  {
    name: 'Hey Open: Agents & creative (low)',
    short: 'agents',
    weight: 0.5,
    inAll: false,
    query: '("no-code agent" OR "AI video generator" OR ("AI agent" no-code))',
    match: /(no-?code agent|ai video generator)/,
  },
  {
    name: 'Hey Open: Token talk',
    short: 'tokens',
    weight: 1,
    minFollowers: 2000,
    minLikes: 20,
    query: `(($VVV OR $DIEM OR "VVV burn" OR "VVV staking" OR "DIEM token" OR "compute credit token" OR ("compute credits" token)) ${PROMO_EXCLUSIONS})`,
    match: /(\$vvv|\$diem|vvv (burn|stak)|diem token|compute[- ]credits?)/,
  },
  {
    name: 'Hey Open: Competitor watch',
    short: 'competitors',
    weight: 2.5,
    query: '(from:VeniceAI OR from:ErikVoorhees OR from:genspark_ai OR from:chaton_app OR from:getnovaapp OR @VeniceAI OR @genspark_ai OR @chaton_app OR "Venice AI" OR "Genspark Router" OR url:venice.ai OR url:chaton.ai OR url:novaapp.ai OR url:tryparrotai.com OR "Parrot AI" OR "AI Genie")',
    match: /(venice(ai|\.ai| ai)|genspark|chaton|novaapp|parrot ?ai|tryparrotai|ai genie|voorhees)/,
  },
  {
    name: 'Hey Open: Brand mentions',
    short: 'brand',
    weight: 3,
    query: '(@heyopenai OR from:heyopenai OR "Hey Open AI" OR heyopen)',
    match: /(heyopenai|\bhey ?open\b)/,
  },
];

export const HEYOPEN_TOPICS = HEYOPEN_THEMES.map((t) => t.name);
export const HEYOPEN_ALL_TOPIC = 'Hey Open (all themes)';

const THEME_BY_NAME = new Map(HEYOPEN_THEMES.map((t) => [t.name, t]));

/** Hey Open themes a post belongs to (by text, plus the author for competitor posts). */
export function heyOpenThemesFor(text, authorHandle = '') {
  const lower = String(text || '').toLowerCase();
  const author = String(authorHandle || '').replace(/^@/, '').toLowerCase();
  const out = HEYOPEN_THEMES.filter((t) => t.match.test(lower)).map((t) => t.name);
  if (COMPETITOR_HANDLE_SET.has(author) && !out.includes('Hey Open: Competitor watch')) out.push('Hey Open: Competitor watch');
  if (author === BRAND_HANDLE && !out.includes('Hey Open: Brand mentions')) out.push('Hey Open: Brand mentions');
  return out;
}

/** How closely a post fits what Hey Open wants to show up in (0 = not at all). */
export function heyOpenRelevance(themes) {
  return (themes || []).reduce((n, name) => n + (THEME_BY_NAME.get(name)?.weight || 0), 0);
}

const SPAM_TEXT = /(giveaway|airdrop|retweet to win|follow (&|and) (rt|retweet)|like (&|and) (rt|retweet)|tag \d+ friends|presale|whitelist spot|free mint|\b\d{2,4}x (gem|potential)|dm me|link in bio|onlyfans|fansly|t\.me\/|telegram\.me|join (my|our) telegram)/i;
const EXPLICIT_TEXT = /(\bporn\b|\bnudes?\b|\bxxx\b|\bhentai\b|\b18\+|\bnsfw (pics|content|chat) (here|free|link))/i;
const DAY_MS = 86_400_000;

/**
 * Why a fetched post should be dropped from the Hey Open feed, or '' to keep it.
 * `post` is the mapped post; `user` is the X user object (for account age).
 */
export function heyOpenRejectReason(post, user = {}, now = Date.now()) {
  const text = String(post.fullText || post.text || '');
  if (SPAM_TEXT.test(text)) return 'spam or giveaway';
  if (EXPLICIT_TEXT.test(text)) return 'explicit';
  if ((post.cashtagCount || 0) > 3) return 'cashtag shilling';
  if ((post.hashtagCount || 0) > 4) return 'hashtag spam';
  // Never show explicit media: X marks it possibly_sensitive.
  if (post.possiblySensitive && (post.mediaTypes || []).length) return 'sensitive media';
  const themes = post.heyOpenThemes || [];
  if ((themes.includes('Hey Open: NSFW AI (topic)') || themes.includes('Hey Open: Uncensored AI')) && (post.mediaTypes || []).length && post.possiblySensitive !== false) {
    return 'media on an NSFW or uncensored post';
  }
  const followers = Number(post.authorFollowers || 0);
  const handle = String(post.handle || '').replace(/^@/, '').toLowerCase();
  const isTracked = COMPETITOR_HANDLE_SET.has(handle) || handle === BRAND_HANDLE;
  if (!isTracked) {
    if (followers < 200) return 'author under 200 followers';
    const created = user?.created_at ? new Date(user.created_at).getTime() : 0;
    if (created && now - created < 30 * DAY_MS) return 'account under 30 days old';
    const following = Number(user?.public_metrics?.following_count || 0);
    if (followers < 2000 && following > followers * 8) return 'follow-farming account';
  }
  for (const name of themes) {
    const t = THEME_BY_NAME.get(name);
    if (!t || isTracked) continue;
    if (t.minFollowers && followers < t.minFollowers) return `${t.short}: author under ${t.minFollowers} followers`;
    if (t.minLikes && Number(post.likes || 0) < t.minLikes) return `${t.short}: under ${t.minLikes} likes`;
  }
  return '';
}

/**
 * Engagement bar for Hey Open posts. A 3-hour digest needs posts before they
 * reach the feed's usual 3K views, so the bar is lower but still needs proof
 * of real engagement or a credible author. Brand and competitor posts always pass.
 */
export function heyOpenEngagementOk(post) {
  const handle = String(post.handle || '').replace(/^@/, '').toLowerCase();
  if (COMPETITOR_HANDLE_SET.has(handle) || handle === BRAND_HANDLE) return true;
  const likes = Number(post.likes || 0);
  const views = Number(post.views || 0);
  const followers = Number(post.authorFollowers || 0);
  return likes >= 20 || (views >= 1000 && likes >= 5) || (followers >= 10_000 && likes >= 3);
}

// ---- Reply guardrails -------------------------------------------------------

export const ABOUT = `About Hey Open: an AI model-routing platform, live at heyopen.ai. It changes how people access AI, beyond the prompt era. Themes: private AI and uncensored AI. Standout feature: unified memory across models, so your context follows you when you switch models. Built for solopreneurs and non-experts: simple tools, pay per use, crypto payments supported.`;
const HARD_RULES = `- Privacy is a layered choice. Never claim zero data retention, and never claim TEEs or secure enclaves everywhere.
- Never frame Hey Open as a Venice clone or as a developer tooling company.
- Never name or compare against competitors (Venice, Genspark, ChatOn, Nova, Parrot AI, AI Genie, OpenRouter), even when replying to them.
- Never mention Hey Open pricing, token tickers, staking or launch dates.
- Never repeat unverified claims from the post or anyone else.
- Never mention a city or location.
- Don't pile onto Venice controversies.`;

/** Rules for every drafted reply. Not editable in Admin settings. */
export const HEYOPEN_REPLY_RULES = `You are writing for Hey Open (@${BRAND_HANDLE}), OpenLedger's AI product, so it shows up naturally in the AI conversations on X that matter to it.
${ABOUT}

Voice: direct and practical builder voice. Plain words a non-technical reader trusts, not engineer jargon. No em dashes, no superlatives, no AI promo language, no hashtags, very little emoji, never explicit.

Hard rules:
- Write "@${BRAND_HANDLE}", never the plain name "Hey Open". Mention it in at most one or two of the five replies, and only where it fits naturally.
${HARD_RULES}`;

/** The same facts and limits for posts of our own. How each account sounds comes from its persona. */
export const HEYOPEN_POST_RULES = `${ABOUT}

Hard rules, stronger than any persona:
- Most posts should not mention Hey Open at all. When one does, write "@${BRAND_HANDLE}", once.
- No em dashes, no hashtags, never explicit.
${HARD_RULES}`;

const COMPETITOR_NAMES = /\b(venice|genspark|chaton|nova ?app|parrot ?ai|ai genie|openrouter|erik voorhees)\b/i;
const FORBIDDEN_CLAIMS = [
  [/zero (data )?retention|no data retention|never (store|log|keep) (any|your) data/i, 'claims zero data retention'],
  [/\btees?\b.{0,20}everywhere|secure enclaves? everywhere/i, 'claims TEEs everywhere'],
  [/\$[A-Za-z]{2,10}\b/, 'mentions a token ticker'],
  [/\bstak(e|ing)\b/i, 'mentions staking'],
  [/\b(launch(es|ing)? (on|in|date)|going live on|coming (on|in) (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/i, 'mentions a launch date'],
  [/\bvenice clone\b|\bdev(eloper)? tool(ing)? (company|platform)\b/i, 'off-positioning'],
  [/#\w+.*#\w+/, 'hashtags'],
];

/**
 * Clean one drafted reply and list what still breaks the rules.
 * Fixes what can be fixed safely (dashes, the brand handle) and flags the rest.
 */
export function applyReplyGuards(raw) {
  let text = String(raw || '').trim();
  // No em or en dashes: turn them into commas.
  text = text.replace(/\s*[—–]\s*/g, ', ').replace(/,\s*,/g, ',');
  // Always tag the brand instead of writing its plain name.
  text = text.replace(/(^|[^@\w])(?:Hey ?Open|HEY ?OPEN|Heyopen)(?:\s?AI)?\b(?!\.ai)/g, (_, pre) => `${pre}@${BRAND_HANDLE}`);
  const violations = [];
  if (COMPETITOR_NAMES.test(text)) violations.push('names a competitor');
  for (const [re, label] of FORBIDDEN_CLAIMS) if (re.test(text)) violations.push(label);
  // Pricing is only off limits for Hey Open itself; "$200 a month for ChatGPT" is fine.
  if (/@heyopenai/i.test(text) && /\b(pricing|priced at|free tier|plans? start|our price|its price)\b/i.test(text)) {
    violations.push('mentions pricing next to @heyopenai');
  }
  const brandMentions = (text.match(new RegExp(`@${BRAND_HANDLE}\\b`, 'gi')) || []).length;
  if (brandMentions > 1) violations.push('tags @heyopenai more than once');
  return { text, violations };
}
