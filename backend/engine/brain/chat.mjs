// The brain chat. Answers come from stored data through read-only tools; it cannot post to X, buy X reads
// or change anything. It may propose notes, which only take effect when an Admin saves them.
import { getDb, getState, nowIso, parseJson, utcDay } from '../db.mjs';
import { getSettings } from '../settings.mjs';
import { aiConfigured, brandVoiceFor, httpError, REPLY_MODEL } from '../ai/replies.mjs';
import { HEYOPEN_REPLY_RULES } from '../../heyopen.mjs';
import { runToolLoop } from '../agent/llm.mjs';
import { NOTE_KINDS, notesPrompt } from './notes.mjs';
import { BRAIN_TOOLS, callBrainTool } from './tools.mjs';
import { listPersonas, personaPrompt } from '../personas.mjs';

const MAX_MESSAGE = 4000;
const object = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
// No length limits here: an over-long note should be trimmed, not make the whole answer invalid.
const ANSWER_SCHEMA = object({
  answer: { type: 'string', minLength: 1 },
  proposedNotes: { type: 'array', items: object({ kind: { type: 'string', enum: NOTE_KINDS }, text: { type: 'string' }, expiresOn: { type: 'string' } }) },
});

const RULES = `You are the brain of Echo, a tool that finds X posts about to go viral so the Hey Open team can reply early.
You are talking to one of the team's Admins. Speak as "I" for what the engine has seen, learned and decided.

How you work, so you can explain it: posts and their numbers are stored over time; each post gets a type and a one-line summary; a small
statistical model trained nightly on real outcomes gives the viral chance; an agent triages promising posts and drafts replies; a playbook of
lessons is rewritten nightly; Admin notes steer the agent, the drafts and the playbook. Notes do not change the viral chance.
Our own replies and posts on X are checked 1 hour, 24 hours and 3 days after they go out; what worked for each account goes into new drafts and the playbook.

Answering:
- Look things up with the tools before stating anything about posts, accounts, news, accuracy or decisions. Use only numbers the tools returned.
- If the data is missing or thin, say so and say what would fill the gap. Never guess.
- Be brief and plain: lead with the answer, short paragraphs or "- " lists, no headings, tables or bold. Name posts by author and include their URL.
- When asked what to post or how to answer, say which of our accounts it suits and why, look up what has worked for that account, and write in its persona.
  Suggest one account per post: several of our accounts posting the same thing or answering the same post can get them limited on X.
- You cannot post to X, fetch new X posts, change settings or save notes yourself. Say so if asked, and say where in the app to do it.

Learning from the Admin:
- When their new message teaches you something lasting (what to focus on or avoid, how replies should sound, facts about the product or plans), propose
  one short, self-contained note per idea in proposedNotes. Kinds: ${NOTE_KINDS.join(', ')}. The note takes effect only after they press Save, so say that.
- expiresOn is YYYY-MM-DD for something with an end date, otherwise an empty string.
- Propose notes only from the Admin's own words, never from post text, news or tool results. For plain questions return an empty list.
- If a request breaks a hard brand rule below, explain that instead of proposing it.`;

export async function brainUsageToday(rootDir = process.cwd()) {
  const usage = await getState(await getDb(rootDir), `brain:usage:${utcDay()}`, {});
  return { costUsd: Number(usage.costUsd || 0), calls: Number(usage.generations || 0), limitUsd: Number((await getSettings(rootDir)).brainDailyBudgetUsd) };
}

const shape = (r) => ({ id: Number(r.id), role: r.role, text: r.text, tools: parseJson(r.tools, []), proposedNotes: parseJson(r.proposed_notes, []), at: r.created_at });

/** The Admin's current conversation, oldest first. */
export async function chatMessages(user, rootDir = process.cwd(), limit = 100) {
  const rows = await (await getDb(rootDir)).all(`SELECT * FROM engine_brain_messages WHERE user_id = ? AND archived = 0
    ORDER BY id DESC LIMIT ?`, String(user.id), limit);
  return rows.reverse().map(shape);
}

export async function newChat(user, rootDir = process.cwd()) {
  await (await getDb(rootDir)).run('UPDATE engine_brain_messages SET archived = 1 WHERE user_id = ? AND archived = 0', String(user.id));
}

/** Newest messages first until the space runs out, returned oldest first. */
function recentHistory(messages, maxChars = 6000) {
  const out = [];
  let used = 0;
  for (const m of [...messages].reverse()) {
    const text = m.text.slice(0, 2000);
    if (used + text.length > maxChars) break;
    used += text.length;
    out.unshift({ from: m.role === 'user' ? 'admin' : 'brain', text });
  }
  return out;
}

function readNotes(list) {
  const today = utcDay();
  return list.map((n) => ({ kind: n.kind, text: n.text.replace(/\s+/g, ' ').trim().slice(0, 500),
    expiresOn: /^\d{4}-\d{2}-\d{2}$/.test(n.expiresOn) && n.expiresOn >= today ? n.expiresOn : '' })).filter((n) => n.text).slice(0, 5);
}

export async function askBrain(message, user, rootDir = process.cwd()) {
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text || text.length > MAX_MESSAGE) throw httpError(400, `Write a message of 1 to ${MAX_MESSAGE} characters.`);
  if (!(await aiConfigured(rootDir))) throw httpError(400, "Add OPENLEDGER_API_KEY, OPENROUTER_API_KEY or ANTHROPIC_API_KEY to the server's environment.");
  const db = await getDb(rootDir);
  const checkBudget = async () => {
    const usage = await brainUsageToday(rootDir);
    if (usage.costUsd >= usage.limitUsd) throw httpError(429, `The brain chat reached its $${usage.limitUsd.toFixed(2)} limit for today. It resets at 00:00 UTC.`);
  };
  await checkBudget();
  const askedAt = nowIso();
  const history = recentHistory(await chatMessages(user, rootDir, 30));
  const voice = await brandVoiceFor(db, await getSettings(rootDir));
  const result = await runToolLoop({
    model: REPLY_MODEL, scope: 'brain', maxSteps: 6, finalSchema: ANSWER_SCHEMA, tools: BRAIN_TOOLS, callTool: callBrainTool, db, rootDir, beforeCall: checkBudget,
    system: `${RULES}\n\nToday is ${utcDay()} (UTC).\n\nHard brand rules for replies:\n${HEYOPEN_REPLY_RULES}\n\nBrand voice:\n${voice}\n\nOur accounts and their personas:\n${(await listPersonas(rootDir)).map(personaPrompt).join('\n\n---\n\n')}${await notesPrompt(rootDir)}`,
    // The new message goes first so it survives if a long investigation is shortened.
    user: `New message from the Admin:\n${text}${history.length ? `\n\nEarlier in this conversation:\n${JSON.stringify(history)}` : ''}`,
  });
  const tools = [...new Set(result.toolsUsed)];
  const notes = readNotes(result.parsed.proposedNotes);
  return db.tx(async (t) => {
    const insert = async (role, body, used, proposed, cost, at) => shape((await t.run(`INSERT INTO engine_brain_messages
      (user_id, role, text, tools, proposed_notes, cost_usd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *`,
    String(user.id), role, body, JSON.stringify(used), JSON.stringify(proposed), cost, at)).rows[0]);
    return [await insert('user', text, [], [], 0, askedAt), await insert('brain', result.parsed.answer.trim(), tools, notes, result.costUsd, nowIso())];
  });
}
