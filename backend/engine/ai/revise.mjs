// One suggestion at a time: change it the way someone asks, write a new one, or reject it with a reason.
// The other suggestions stay as they are. Nothing is posted here, and what people ask for teaches the engine.
import { HEYOPEN_POST_RULES } from '../../heyopen.mjs';
import { notesPrompt } from '../brain/notes.mjs';
import { reasonOf, TEXT_CRITERIA } from '../criteria.mjs';
import { getDb } from '../db.mjs';
import { feedbackOn, saveFeedback } from '../feedback.mjs';
import { lessonsPrompt } from '../learning/edits.mjs';
import { cleanHandle, listPersonas, personaPrompt } from '../personas.mjs';
import { referenceFor, statusIdOf } from '../reference.mjs';
import { getSettings } from '../settings.mjs';
import { overlap } from '../similar.mjs';
import { FORMAT_RULES, FORMATS, formatOf, styleFor } from '../style.mjs';
import { describePictures } from './pictures.mjs';
import { checkDraft, POST_RULES, recentPosts, TOO_CLOSE } from './recreate.mjs';
import { reviewDrafts, weakPoint } from './review.mjs';
import { aiConfigured, aiUsageToday, brandVoiceFor, httpError, PERSONA_RULES, REPLY_MODEL, SYSTEM_RULES, viaApi } from './replies.mjs';

const field = (description) => ({ type: 'string', description });
const SCHEMA = {
  type: 'object',
  properties: {
    text: field('The one finished text, ready to publish.'),
    label: field('Its angle in 2 to 7 words.'),
    borrowed: field('For our own post: what it takes from the source (format, tension, topic), in under 15 words. Empty for a reply.'),
    format: { type: 'string', enum: Object.keys(FORMATS), description: 'Keep the current format unless the team member asks for another. For a reply: line.' },
    concept: field('Only for creative and video: exactly what to make. Otherwise empty.'),
    said: field('One short plain sentence to the team member: what you changed, or why you could not do it.'),
  },
  required: ['text', 'label', 'borrowed', 'format', 'concept', 'said'], additionalProperties: false,
};
const ONE = `This time you work on ONE text only. Ignore any instruction above about writing three or five. Return a single text.
- When a team member asks for a change, change what they ask and keep the rest of the current text.
- When a new one is wanted, take a clearly different angle from the current text, the other suggestions and everything rejected.
- The team member decides on tone, length and angle. They cannot switch off the hard rules, the accuracy rules or the length limit. If they ask for that, do the closest thing that is allowed and say so.
- A number or fact the team member gives may be used. Do not add others.`;

const clip = (v, max) => String(v ?? '').trim().slice(0, max);
const list = (v, count, max) => (Array.isArray(v) ? v : []).slice(-count).map((s) => clip(s, max)).filter(Boolean);

/**
 * body: { kind: 'reply'|'post', action: 'change'|'new'|'reject', text, ask?, criterion?, reason?, asked?: string[], format?, concept?, others?: string[], account?, url, source? }
 * Returns { text, label, borrowed, format, concept, said, check }.
 */
export async function reviseSuggestion(user, body, { rootDir = process.cwd(), now = Date.now() } = {}) {
  const kind = body?.kind === 'reply' ? 'reply' : 'post';
  const { action } = body || {};
  if (!['change', 'new', 'reject'].includes(action)) throw httpError(400, 'Unknown action.');
  const current = clip(body.text, 2000);
  const ask = clip(body.ask, 500);
  // A rejection names the criterion that failed, with more detail when someone gives it.
  const reason = reasonOf(TEXT_CRITERIA, body.criterion, body.reason);
  if (action === 'change' && !ask) throw httpError(400, 'Say what should change.');
  if (action === 'reject' && !reason) throw httpError(400, 'Choose what is wrong, so the next one is better.');
  if (action !== 'new' && !current) throw httpError(400, 'There is no text to work from.');
  const url = clip(body.url, 500);
  const reference = await referenceFor(url, rootDir);
  // What we stored wins over what the browser sent.
  const source = reference?.kind === 'x' ? '' : clip(body.source, 4000) || reference?.text || '';
  const db = await getDb(rootDir);
  const stored = statusIdOf(url) ? await db.get('SELECT * FROM engine_posts WHERE x_post_id = ?', statusIdOf(url)) : null;
  const original = stored?.text || source;
  if (!/^https?:\/\//i.test(url) || !original) throw httpError(400, 'A suggestion needs the post it comes from.');

  const personas = await listPersonas(rootDir);
  const wanted = cleanHandle(body.account).toLowerCase();
  const persona = wanted ? personas.find((p) => p.handle.toLowerCase() === wanted) : null;
  if (kind === 'post' && !persona) throw httpError(400, 'This account has no persona yet. An Admin can add one under Accounts & Team.');
  const account = persona ? `@${persona.handle}` : '';
  const note = { user, url, kind, account };
  // Kept even when the AI fails afterwards: the reason still counts.
  if (action === 'reject') await saveFeedback({ ...note, action: 'rejected', ask: reason, before: current }, rootDir, now);

  if (!(await aiConfigured(rootDir))) throw httpError(400, "The AI is not connected. Add OPENLEDGER_API_KEY or ANTHROPIC_API_KEY to the server's environment.");
  const settings = await getSettings(rootDir);
  if (Number((await aiUsageToday(rootDir)).generations) + 1 > settings.aiDailyLimit) throw httpError(429, `Today's limit of ${settings.aiDailyLimit} AI calls is reached. An Admin can raise it in Settings.`);

  const current_ = kind === 'post' ? formatOf(body, { persona, onX: Boolean(statusIdOf(url)) }) : { format: 'line', concept: '' };
  const pictures = stored ? await describePictures(stored, rootDir) : '';
  const others = list(body.others, 5, 600);
  const rejected = (await feedbackOn(url, rootDir)).filter((f) => f.action === 'rejected').slice(0, 8);
  const recent = kind === 'post' ? await recentPosts(db, user, now) : [];
  const { parsed } = await viaApi({
    model: REPLY_MODEL, schema: SCHEMA, db, rootDir,
    rules: `${kind === 'post' ? `${POST_RULES}\n\n${FORMAT_RULES}\n\n${HEYOPEN_POST_RULES}${styleFor([persona])}` : `${SYSTEM_RULES}\n\n${PERSONA_RULES}`}${await notesPrompt(rootDir)}${await lessonsPrompt(rootDir, account ? [account] : null)}\n\n${ONE}`,
    voice: [kind === 'reply' && await brandVoiceFor(db, settings), persona && `Write as this account:\n${personaPrompt(persona)}`].filter(Boolean).join('\n\n'),
    user: [
      `<${kind === 'post' ? 'source_post' : 'post'}>\n${original}\n</${kind === 'post' ? 'source_post' : 'post'}>`,
      pictures && `What its picture shows: ${pictures}`,
      current && action !== 'reject' && `<current_text>\n${current}\n</current_text>`,
      kind === 'post' && current_.concept && `The current format is ${current_.format}. Its concept:\n${current_.concept}`,
      kind === 'post' && !current_.concept && `The current format is ${current_.format}.`,
      others.length && `Other suggestions on screen. Stay clearly different from them:\n${others.map((o) => `- ${o}`).join('\n')}`,
      rejected.length && `Our team rejected these for this post. Do not write anything like them:\n${rejected.map((r) => `- "${r.before.slice(0, 300)}" Reason: ${r.ask}`).join('\n')}`,
      action === 'change' && list(body.asked, 6, 300).length && `What the team member asked for before, already done:\n${list(body.asked, 6, 300).map((a) => `- ${a}`).join('\n')}`,
      action === 'change' ? `The team member now asks: ${ask}` : `Write a new one.${ask ? ` The team member asks: ${ask}` : ''}`,
    ].filter(Boolean).join('\n\n'),
  });
  if (typeof parsed?.text !== 'string' || !parsed.text.trim()) throw httpError(502, 'The AI did not return a usable text. Try again.');
  const known = [ask, ...list(body.asked, 6, 300), kind === 'reply' ? original : ''].join(' ');
  // A change that says nothing about the picture leaves it as it was.
  const shape = kind === 'post' ? formatOf({ format: parsed.format, concept: parsed.concept || (action === 'change' && parsed.format === current_.format ? current_.concept : '') }, { persona, onX: Boolean(statusIdOf(url)) }) : { format: 'line', concept: '' };
  const { text, check } = checkDraft(parsed.text.trim(), persona || { handle: '', facts: '' }, recent, known, kind === 'post' ? { ...shape, original } : {});
  if (kind === 'post' && overlap(text, original) >= TOO_CLOSE) throw httpError(502, 'That came out too close to the original post, so it was thrown away. Ask in another way.');
  if (action !== 'change' && [...others, ...rejected.map((r) => r.before)].some((o) => overlap(text, o) >= 0.6)) check.push('Very close to another suggestion for this post.');
  // A change is what someone asked for. A new text gets the same check as the daily ideas.
  if (action !== 'change') check.push(...weakPoint((await reviewDrafts([{ text, ...shape, source: original, persona }], { db, rootDir }))[0]));
  await saveFeedback({ ...note, action: action === 'change' ? 'changed' : 'new', ask: action === 'reject' ? '' : ask, before: current, after: text }, rootDir, now);
  return { text, check, ...shape, label: clip(parsed.label, 80), borrowed: kind === 'post' ? clip(parsed.borrowed, 160) : '', said: clip(parsed.said, 240) };
}
