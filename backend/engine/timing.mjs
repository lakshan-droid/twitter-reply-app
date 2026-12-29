// When to post. Counted from our own numbers and from the age of the original; no AI guesses a time.
import { parseJson } from './db.mjs';
import { cleanHandle } from './personas.mjs';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Three-hour blocks (UTC): single hours are too thin to compare. */
const BLOCK = 3 * HOUR;
/** A daily brief is for today, so no time is further away than this. */
const AHEAD = 18 * HOUR;

/**
 * For each account the hours (UTC) its posts usually get the most views, or the hours posts in our field go viral
 * most. `blocks` holds the value of all eight blocks of the day, null where we know too little.
 */
export async function bestHours(db, handles, now = Date.now()) {
  const own = await db.all("SELECT account, posted_ms, checks FROM engine_results WHERE dropped IS NULL AND posted_ms >= ?", now - 90 * DAY);
  const field = await db.all('SELECT posted_at, is_viral FROM engine_posts WHERE is_viral IS NOT NULL AND posted_at >= ?', new Date(now - 30 * DAY).toISOString());
  const best = (list, needed) => {
    const seen = Array.from({ length: 8 }, () => []);
    for (const { hour, value } of list) seen[Math.floor(hour / 3)].push(value);
    const blocks = seen.map((v) => (v.length >= needed ? v.reduce((x, y) => x + y, 0) / v.length : null));
    const known = blocks.filter((v) => v !== null);
    const top = Math.max(...known);
    if (known.length < 2 || top <= Math.min(...known) * 1.2) return null;
    const from = blocks.indexOf(top) * 3;
    return { from, to: (from + 3) % 24, blocks };
  };
  const general = best(field.map((r) => ({ hour: new Date(r.posted_at).getUTCHours(), value: Number(r.is_viral) })), 25);
  return new Map(handles.map((h) => {
    const mine = own.filter((r) => cleanHandle(r.account).toLowerCase() === cleanHandle(h).toLowerCase()).flatMap((r) => {
      const c = parseJson(r.checks, {});
      const day = c['24h'] || c['3d'];
      return day ? [{ hour: new Date(Number(r.posted_ms)).getUTCHours(), value: Math.log1p(Number(day.views) || 0) }] : [];
    });
    const ours = best(mine, 5);
    const pick = ours || general;
    return [h, pick ? { ...pick, basis: ours ? 'own' : 'field' } : null];
  }));
}

/**
 * The three hours to post one idea in, as { from, to, until, basis } in milliseconds. `until` is when the original is
 * too old: 24 hours, or 48 when it is nearly there already. `taken` holds the windows of the account's other ideas,
 * so they do not all go out at once. Without known hours, sooner is better.
 */
export function windowFor({ postedAt, best = null, taken = [], now }) {
  const posted = Date.parse(postedAt);
  const start = Number.isFinite(posted) ? posted : now;
  const until = start + (now < start + 21 * HOUR ? DAY : 2 * DAY);
  const end = Math.min(until, now + AHEAD);
  const known = (best?.blocks || []).filter((v) => v !== null);
  const usual = known.reduce((a, b) => a + b, 0) / (known.length || 1);
  const slots = [];
  for (let at = Math.floor(now / BLOCK) * BLOCK; at < end; at += BLOCK) {
    const [from, to] = [Math.max(at, now), Math.min(at + BLOCK, end)];
    if (to - from >= HOUR) slots.push({ from, to, value: best?.blocks?.[new Date(at).getUTCHours() / 3] ?? usual });
  }
  const free = slots.filter((s) => !taken.some((t) => t && s.from < t.to && t.from < s.to));
  const pick = (free.length ? free : slots).sort((a, b) => b.value - a.value || a.from - b.from)[0];
  return { from: pick?.from ?? now, to: pick?.to ?? Math.max(until, now), until: Math.max(until, now), basis: best?.basis || 'fresh' };
}

/** later: not yet. now: this is the moment. late: past it, but the original is still fresh enough. gone: too old. */
export const windowState = (w, now) => (now < w.from ? 'later' : now <= w.to ? 'now' : now < w.until ? 'late' : 'gone');
