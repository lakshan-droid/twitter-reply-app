// Offline test of personas and "our version", through the real HTTP handler with a pretend AI.
// Uses SQLite; set BRAIN_TEST_PG_URL to an empty test database to run the same checks on Postgres.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const home = process.cwd();
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'recreate-'));
for (const key of Object.keys(process.env)) {
  if (/^(TREG_|ZERNIO_|SUPABASE|DATABASE_URL|ENGINE_DB|X_|OPENLEDGER|OPENROUTER|ANTHROPIC)/.test(key) && key !== 'ENGINE_DB_POOL') delete process.env[key];
}
if (process.env.BRAIN_TEST_PG_URL) process.env.SUPABASE_DB_URL = process.env.BRAIN_TEST_PG_URL;
else process.env.ENGINE_DB_PATH = path.join(root, 'engine.db');
process.env.ANTHROPIC_CONFIG_DIR = path.join(root, 'no-login'); // this computer may be signed in
process.chdir(root);

const asked = [];
let answer;
/** Scores for the check of drafts: one entry per draft, or null when the check fails. */
let review = null;
const reviewed = [];
const fine = { originality: 8, personality: 8, engagement: 8, human: 8, safe: 9, why: 'Nothing big.' };
globalThis.fetch = async (url, options) => {
  const body = JSON.parse(options.body);
  if (body.response_format.json_schema.schema.properties.reviews) {
    reviewed.push(body);
    if (!review) return new Response('{}', { status: 500 });
    const drafts = JSON.parse(body.messages[1].content);
    return new Response(JSON.stringify({ model: 'test', usage: {}, choices: [{ message: { content: JSON.stringify({ reviews: drafts.map((d) => ({ index: d.index, ...fine, ...review(d) })) }) } }] }), { status: 200 });
  }
  asked.push(body);
  return new Response(JSON.stringify({ model: 'test', usage: { prompt_tokens: 10, completion_tokens: 5 }, choices: [{ message: { content: JSON.stringify(answer) } }] }), { status: 200 });
};

const { handleEngineRequest } = await import('../backend/engine/routes.mjs');
const { overlap } = await import('../backend/engine/ai/recreate.mjs');
const { updateSettings } = await import('../backend/engine/settings.mjs');
const { closeAll, getDb } = await import('../backend/engine/db.mjs');
const users = { admin: { id: 0, name: 'Lakshan', role: 'Admin' }, arun: { id: 2, name: 'Arun', role: 'Member' }, mia: { id: 3, name: 'Mia', role: 'Member' } };
const call = async (who, method, p, body) => {
  let out;
  await handleEngineRequest({ method, headers: {} }, {}, { user: users[who], url: new URL(`http://x${p}`), readJsonBody: async () => body, sendJson: (_r, status, data) => { out = { status, ...data }; }, ip: '', rootDir: root });
  return out;
};
const make = (texts, extra = {}) => ({ works: 'It names a shared worry.', account: '@ramkumartweet', reason: 'It is about privacy.', fits: true, versions: texts.map((text, i) => ({ angle: `Angle ${i}`, text })), ...extra });
const source = { text: 'Governments want an ID check before you may talk to a chatbot. Think about how strange that is.', url: 'https://x.com/someone/status/1' };
const good = ['Privacy is boring until the day you need it.', 'Nobody asks for a passport when you open a notebook.', 'Open weights already left the building.'];

try {
  // personas: three first drafts, only Admins change them
  const first = (await call('arun', 'GET', '/api/engine/personas')).personas;
  assert.deepEqual(first.map((p) => [p.handle, p.checked]), [['Ramkumartweet', false], ['ElangovanKamesh', false], ['HeyOpenAI', false]]);
  assert.equal((await call('arun', 'PUT', '/api/engine/personas', first[0])).status, 403);
  assert.equal((await call('admin', 'PUT', '/api/engine/personas', { ...first[0], handle: 'not ok!' })).status, 400);
  assert.equal((await call('admin', 'PUT', '/api/engine/personas', { ...first[0], voice: ' ' })).status, 400);
  assert.equal((await call('admin', 'PUT', '/api/engine/personas', { ...first[0], handle: '@RAMKUMARTWEET', voice: 'Calm and exact.' })).persona.checked, true);
  await call('admin', 'PUT', '/api/engine/personas', { handle: 'fourth', role: 'Someone', voice: 'Loud' });
  const people = (await call('arun', 'GET', '/api/engine/personas')).personas;
  assert.deepEqual(people.map((p) => [p.handle.toLowerCase(), p.checked]), [['ramkumartweet', true], ['elangovankamesh', false], ['heyopenai', false], ['fourth', true]]);

  // refused before any AI call
  assert.equal((await call('arun', 'POST', '/api/engine/recreate', source)).status, 400, 'No AI key');
  process.env.OPENLEDGER_API_KEY = 'test';
  assert.equal((await call('arun', 'POST', '/api/engine/recreate', { text: ' ' })).status, 400);
  assert.equal((await call('arun', 'POST', '/api/engine/recreate', { ...source, account: 'nobody' })).status, 400);
  assert.equal(asked.length, 0);

  // the AI chooses the account; the prompt holds every persona, the saved one included
  answer = make(good);
  const auto = await call('arun', 'POST', '/api/engine/recreate', source);
  assert.deepEqual([auto.status, auto.account, auto.chosen, auto.checked, auto.versions.length, auto.already], [200, '@RAMKUMARTWEET', true, true, 3, []]);
  const system = asked[0].messages[0].content;
  for (const part of ['Calm and exact.', '@ElangovanKamesh', '@HeyOpenAI', 'Never name or compare against competitors']) assert.ok(system.includes(part), part);
  assert.ok(asked[0].messages[1].content.includes(source.text));

  // a chosen account wins over what the AI says, and the company does not tag itself
  answer = make(['Ask Hey Open for a poem about your cat.', good[0], good[1]]);
  const brand = await call('arun', 'POST', '/api/engine/recreate', { ...source, account: '@heyopenai' });
  assert.equal(brand.account, '@HeyOpenAI');
  assert.ok(brand.versions.some((v) => v.text === 'Ask HeyOpen for a poem about your cat.'), JSON.stringify(brand.versions));
  assert.ok(!asked.at(-1).messages[0].content.includes('@ElangovanKamesh'), 'Only the chosen persona');

  // every version is checked on our writing criteria; a weak one stays, with its weak point named
  review = (d) => (d.untrusted_draft === good[1] ? { engagement: 5, why: 'Nobody would answer.' } : {});
  answer = make(good);
  const weak = await call('arun', 'POST', '/api/engine/recreate', source);
  assert.deepEqual(weak.versions.map((v) => v.check.length), [0, 0, 1], 'The weak one comes last');
  assert.match(weak.versions[2].check[0], /Weak on "Would not get reactions": Nobody would answer\./);
  review = null;

  // copies are thrown away; numbers nobody gave, brand rules and length are pointed out, clean ones first
  answer = make([`${source.text} Wild.`, 'About 73% of people use Venice daily.', good[2]]);
  const risky = await call('arun', 'POST', '/api/engine/recreate', source);
  assert.deepEqual(risky.versions.map((v) => v.text), [good[2], 'About 73% of people use Venice daily.']);
  assert.match(risky.versions[1].check.join(' '), /names a competitor.*73/);
  answer = make(['a '.repeat(200), good[0], good[1]]);
  assert.match((await call('arun', 'POST', '/api/engine/recreate', source)).versions.at(-1).check.join(' '), /Too long/);
  answer = make([source.text, source.text, source.text]);
  assert.equal((await call('arun', 'POST', '/api/engine/recreate', source)).status, 502);
  // When the AI would stay out of something, people see why.
  answer = make([], { fits: false, reason: 'This is a party fight.' });
  const skip = await call('arun', 'POST', '/api/engine/recreate', source);
  assert.deepEqual([skip.status, /would skip this one: This is a party fight/.test(skip.error)], [422, true]);

  // what is already waiting for another account is known; a private draft of someone else is not
  const from = { url: source.url, author: '@someone', draft: good[0] };
  const waiting = await call('arun', 'POST', '/api/engine/own', { action: 'submit', text: good[0], from, targets: [{ account: '@ElangovanKamesh' }] });
  assert.deepEqual(waiting.post.from, from);
  await call('arun', 'POST', '/api/engine/own', { action: 'save', text: good[1], from, targets: [{ account: '@HeyOpenAI' }] });
  answer = make(good);
  const mia = await call('mia', 'POST', '/api/engine/recreate', source);
  assert.deepEqual(mia.already, ['@ElangovanKamesh']);
  assert.match(mia.versions.find((v) => v.text === good[0]).check.join(' '), /Very close to a post for @ElangovanKamesh/);
  assert.deepEqual(mia.versions.find((v) => v.text === good[1]).check, []);
  assert.equal((await call('arun', 'POST', '/api/engine/own', { action: 'save', text: 'x', from: { url: 'javascript:alert(1)' } })).post.from, null);

  // the daily limit counts these calls too
  const before = asked.length;
  await updateSettings({ aiDailyLimit: 1 }, root);
  assert.equal((await call('arun', 'POST', '/api/engine/recreate', source)).status, 429);
  assert.equal(asked.length, before);

  assert.equal(overlap('', 'a'), 0);
  assert.ok(overlap('The future of AI is private', 'the future of AI is private!') === 1);
  assert.ok(overlap(good[0], source.text) < 0.2);
  console.log(`recreate-selftest: all checks passed (${(await getDb(root)).dialect})`);
} finally {
  await closeAll();
  process.chdir(home);
  await fs.rm(root, { recursive: true, force: true });
}
