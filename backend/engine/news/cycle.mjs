// One news pass: read due sources, group new items into stories, update heat.
// If a story became hot, re-score recent X posts so ones about it move up.
import { getDb, parseJson } from '../db.mjs';
import { rescoreRecent } from '../learning/scoring.mjs';
import { pollDueSources } from './sources.mjs';
import { clusterNewItems, HOT_HEAT, refreshStoryHeat } from './stories.mjs';

export async function runNewsCycle(rootDir = process.cwd()) {
  const db = await getDb(rootDir);
  const hotBefore = new Set((await db.all('SELECT id FROM engine_news_stories WHERE heat >= ?', HOT_HEAT)).map((r) => Number(r.id)));
  const results = await pollDueSources(rootDir);
  const clustered = await clusterNewItems(rootDir);
  await refreshStoryHeat(rootDir);
  const hotNow = await db.all('SELECT id, title, official, keywords FROM engine_news_stories WHERE heat >= ? AND dismissed = 0', HOT_HEAT);
  const newlyHot = hotNow.filter((s) => !hotBefore.has(Number(s.id)));
  if (newlyHot.length) await rescoreRecent(3, rootDir);
  return {
    sourcesRead: results.length,
    newItems: results.reduce((a, r) => a + (r.added || 0), 0),
    clustered,
    errors: results.filter((r) => r.error).map((e) => `${e.name}: ${e.error}`),
    newlyHot: newlyHot.map((s) => ({ id: Number(s.id), title: s.title, official: Boolean(Number(s.official)), keywords: parseJson(s.keywords, []).slice(0, 5) })),
  };
}
