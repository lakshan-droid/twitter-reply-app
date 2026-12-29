// How alike two short texts are. Used to spot copies, and to see what someone changed in a draft.
const words = (s) => String(s).toLowerCase().replace(/https?:\/\/\S+/g, ' ').replace(/[’']/g, '').match(/[\p{L}\p{N}]+/gu) || [];
/** How much of `a` can be found in `b`, from 0 to 1: shared runs of three words, or nearly the same set of words. */
export function overlap(a, b) {
  const x = words(a);
  const y = words(b);
  if (!x.length || !y.length) return 0;
  const n = Math.min(3, x.length, y.length);
  const runs = (w) => new Set(w.slice(0, w.length - n + 1).map((_, i) => w.slice(i, i + n).join(' ')));
  const inB = runs(y);
  const mine = [...runs(x)];
  const [sx, sy] = [new Set(x), new Set(y)];
  const same = [...sx].filter((w) => sy.has(w)).length;
  return Math.max(mine.filter((r) => inB.has(r)).length / mine.length, sx.size >= 5 ? same / (sx.size + sy.size - same) : 0);
}

/** Below this the writer started over, so it is not an edit of the draft. */
const SAME_DRAFT = 0.25;
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/** The draft this text came from, or null when it was written from scratch. */
export function draftBehind(text, drafts) {
  const best = drafts.map((draft) => ({ draft, near: flat(draft) === flat(text) ? 1 : overlap(text, draft) })).sort((a, b) => b.near - a.near)[0];
  return best && best.near >= SAME_DRAFT ? best.draft : null;
}
