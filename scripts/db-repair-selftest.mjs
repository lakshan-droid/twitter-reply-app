// Offline test: a database version recorded as applied, but with tables or columns missing, repairs itself.
// Uses SQLite; set BRAIN_TEST_PG_URL to an empty test database to run the same checks on Postgres.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'db-repair-'));
for (const key of ['ENGINE_DB_PATH', 'SUPABASE_DB_URL', 'DATABASE_URL', 'VERCEL', 'AWS_LAMBDA_FUNCTION_NAME']) delete process.env[key];
if (process.env.BRAIN_TEST_PG_URL) process.env.SUPABASE_DB_URL = process.env.BRAIN_TEST_PG_URL;
else process.env.ENGINE_DB_PATH = path.join(root, 'engine.db');
const { closeAll, getDb } = await import('../backend/engine/db.mjs');
const warnings = [];
console.warn = (line) => warnings.push(String(line));
const post = (db, id) => db.run(`INSERT INTO engine_posts (x_post_id, author_handle, author_name, text, tweet_url, source, posted_at)
  VALUES (?, '@a', 'A', 'kept', 'https://x.com/a/status/1', 'test', '2026-12-22T00:00:00.000Z')`, id);
try {
  let db = await getDb(root);
  await post(db, '1');
  const versions = (await db.all('SELECT version FROM engine_migrations')).length;

  // Nothing recorded wrongly: reopening changes nothing.
  await closeAll();
  db = await getDb(root);
  assert.deepEqual(warnings, []);

  // The live failure: version 7 is recorded (under another name), its tables and a column are not there.
  await db.exec('DROP TABLE engine_brain_messages');
  await db.exec('DROP TABLE engine_brain_notes');
  await db.exec('ALTER TABLE engine_posts DROP COLUMN post_type');
  await db.run("UPDATE engine_posts SET post_about = 'kept too'");
  await db.run("UPDATE engine_migrations SET name = 'something else' WHERE version = 7");
  await assert.rejects(db.all('SELECT * FROM engine_brain_messages'), /does not exist|no such table/);
  await closeAll();
  db = await getDb(root);
  assert.equal((await db.all('SELECT * FROM engine_brain_messages')).length, 0);
  assert.equal((await db.all('SELECT * FROM engine_brain_notes')).length, 0);
  const row = await db.get('SELECT text, post_type, post_about FROM engine_posts');
  assert.deepEqual({ ...row }, { text: 'kept', post_type: null, post_about: 'kept too' }, 'Existing data and columns are untouched');
  assert.equal((await db.all('SELECT version FROM engine_migrations')).length, versions);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /version 7 .*recorded as "something else"/);
  console.log(`db-repair-selftest: all checks passed (${db.dialect})`);
} finally {
  await closeAll();
  await fs.rm(root, { recursive: true, force: true });
}
