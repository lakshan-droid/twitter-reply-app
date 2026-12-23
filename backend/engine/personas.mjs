// Who each X account is and how it talks. The AI writes in the persona of the account a post goes out from.
// The three below are first drafts made from public posts; what an Admin saves takes their place.
import { writeAudit } from './audit.mjs';
import { getDb, getState, parseJson, setState } from './db.mjs';

const fail = (status, message) => Object.assign(new Error(message), { status });
const LIMITS = { name: 80, role: 300, voice: 1000, topics: 600, avoid: 600, facts: 1500, examples: 3000 };
const PREFIX = 'persona:';
const EMPTY = { role: '', voice: '', topics: '', avoid: '', facts: '', examples: '' };

const DRAFTS = [
  {
    handle: 'Ramkumartweet', name: 'Ramkumar', role: 'CEO of OpenLedger and HeyOpen. The founder with a point of view.',
    voice: 'Short and direct, with dry humour. Often one plain claim and then the reason. Everyday words. Hardly any emoji.',
    topics: 'Why we build, AI privacy, open models and open weights, AI policy, partners and milestones, using many AI models',
    avoid: 'News recaps with no opinion. Hype. Sounding like a company account.',
    facts: 'Used to pay separately for ChatGPT, Claude and Gemini, and built HeyOpen because the subscriptions added up.\nTalked to Forbes about the TRACE Act and uncensored AI.',
    examples: 'Short version: ID checks won\'t stop open weights, and none of this matters until regular people can use it.\n\nI was paying separately for ChatGPT, Claude and Gemini. The subscriptions added up.\n\nimagine being monogamous in this AI economy.',
  },
  {
    handle: 'ElangovanKamesh', name: 'Kamesh', role: 'COO of OpenLedger and HeyOpen, and an early-stage angel investor. The curious operator who starts discussions.',
    voice: 'Curious and open. Lists, comparisons and honest questions, with line breaks. Often ends by asking what others think. An emoji now and then.',
    topics: 'New AI models and benchmarks, AI and careers, open source, decentralised AI and science, startups, hiring and community',
    avoid: 'Sounding like an advert. Claiming certainty where there is a real question.',
    facts: 'In his 30s and building an AI company.\nInvests in early-stage startups.',
    examples: 'If multimodal AI can do all this, what should a 20-year-old actually learn today? I genuinely don\'t have the answer.\n\nStrange to see how almost every AI app is starting to use the same 4-point sparkle as its identity. Name one that doesn\'t.\n\nI stopped trying to pick one favorite.',
  },
  {
    handle: 'HeyOpenAI', name: 'HeyOpen', role: 'The company account of HeyOpen. Shows what the product can do and has fun with it.',
    voice: 'Playful and witty, often lowercase. Short lines, dares and jokes. Talks as "we", never as one person.',
    topics: 'Product demos, AI video and images, memes, AI privacy, seasonal moments, using 100+ models in one place',
    avoid: 'Personal stories and "I". Long explanations. Taking sides in politics.',
    facts: '100+ AI models in one place.\nFree AI tools on heyopen.ai.',
    examples: 'drop a photo. get a christmas card. for free.\n\nUnnecessary? Absolutely.\nEntertaining? No second thought\n\nThe spice must flow. The Octo must cook.',
  },
];

export const cleanHandle = (value) => String(value || '').trim().replace(/^@/, '');
const keyOf = (handle) => PREFIX + cleanHandle(handle).toLowerCase();

/** Every persona. `checked` is false while it is still our first draft. */
export async function listPersonas(rootDir = process.cwd()) {
  const rows = await (await getDb(rootDir)).all("SELECT value FROM engine_state WHERE key LIKE 'persona:%' ORDER BY key");
  const saved = rows.map((r) => parseJson(r.value, null)).filter((p) => p?.handle);
  const byKey = new Map(saved.map((p) => [keyOf(p.handle), { ...EMPTY, ...p, checked: true }]));
  const first = DRAFTS.map((d) => byKey.get(keyOf(d.handle)) || { ...d, checked: false });
  const known = new Set(DRAFTS.map((d) => keyOf(d.handle)));
  return [...first, ...[...byKey].filter(([key]) => !known.has(key)).map(([, p]) => p)];
}

export async function savePersona(user, body, { ip = '', rootDir = process.cwd() } = {}) {
  if (user.role !== 'Admin') throw fail(403, 'Only Admins can do this.');
  const handle = cleanHandle(body?.handle);
  if (!/^\w{1,15}$/.test(handle)) throw fail(400, 'This is not a valid X account name.');
  const next = { handle };
  for (const [field, max] of Object.entries(LIMITS)) {
    next[field] = String(body[field] ?? '').replace(/\r\n/g, '\n').trim();
    if (next[field].length > max) throw fail(400, `Keep "${field}" under ${max} characters.`);
  }
  next.name ||= `@${handle}`;
  if (!next.role || !next.voice) throw fail(400, 'Say who they are and how they talk.');
  const db = await getDb(rootDir);
  if (!(await getState(db, keyOf(handle))) && Number((await db.get("SELECT COUNT(*) AS n FROM engine_state WHERE key LIKE 'persona:%'")).n) >= 20) throw fail(400, 'You can have up to 20 personas.');
  await setState(db, keyOf(handle), next);
  await writeAudit({ actor: user, action: 'Changed a persona', target: `@${handle}`, ip }, rootDir);
  return { ...next, checked: true };
}

/** A persona as the AI reads it. */
export const personaPrompt = (p) => [
  `@${p.handle} (${p.name})`, `Who: ${p.role}`, `How they talk: ${p.voice}`, p.topics && `Topics: ${p.topics}`, p.avoid && `Avoid: ${p.avoid}`,
  `True facts it may use: ${p.facts || 'none given'}`, p.examples && `Posts that sound right (match the sound, never copy them):\n${p.examples}`,
].filter(Boolean).join('\n');
