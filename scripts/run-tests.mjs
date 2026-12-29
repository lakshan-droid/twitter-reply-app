// Runs every offline test, three at a time:  npm test
// With TEST_PG_ADMIN_URL (a Postgres server for testing, never the real one), the tests that support it also run
// on Postgres, each in its own new database.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = new URL('.', import.meta.url);
const files = fs.readdirSync(dir).filter((f) => /^[\w-]*selftest[\w-]*\.mjs$/.test(f)).sort();
const jobs = files.map((file) => ({ file, name: `${file} (sqlite)`, env: {} }));

const admin = process.env.TEST_PG_ADMIN_URL;
if (admin) {
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(admin)) throw new Error('TEST_PG_ADMIN_URL must point at this computer.');
  const { default: pg } = await import('pg');
  const run = async (url, sql) => { const c = new pg.Client({ connectionString: url }); await c.connect(); try { await c.query(sql); } finally { await c.end(); } };
  for (const file of files.filter((f) => fs.readFileSync(new URL(f, dir), 'utf8').includes('BRAIN_TEST_PG_URL'))) {
    const url = new URL(admin);
    url.pathname = `/test_${file.replace(/\W/g, '_')}_${Date.now()}`;
    url.searchParams.set('sslmode', 'disable');
    await run(admin, `CREATE DATABASE ${url.pathname.slice(1)}`);
    // The app's own tables, which the engine reads when they are there.
    await run(url.href, 'CREATE TABLE echo_kv_state (key TEXT PRIMARY KEY, value JSONB); CREATE TABLE echo_posts (id BIGINT PRIMARY KEY, status TEXT, payload JSONB, updated_at TIMESTAMPTZ)');
    jobs.push({ file, name: `${file} (postgres)`, env: { BRAIN_TEST_PG_URL: url.href } });
  }
}

let failed = 0;
const next = async () => {
  for (let job = jobs.shift(); job; job = jobs.shift()) {
    const started = Date.now();
    const { code, out } = await new Promise((resolve) => {
      let text = '';
      const c = spawn(process.execPath, [fileURLToPath(new URL(job.file, dir))], { env: { ...process.env, ...job.env }, stdio: ['ignore', 'pipe', 'pipe'] });
      const stop = setTimeout(() => { text += '\nStopped after 5 minutes.'; c.kill(); }, 5 * 60_000);
      for (const s of [c.stdout, c.stderr]) s.on('data', (d) => { text += d; });
      c.on('close', (exit) => { clearTimeout(stop); resolve({ code: exit, out: text }); });
    });
    console.log(`${code === 0 ? 'ok    ' : 'FAILED'} ${job.name}  ${((Date.now() - started) / 1000).toFixed(1)}s`);
    if (code !== 0) { failed += 1; console.log(out.slice(-4000)); }
  }
};
await Promise.all([next(), next(), next()]);
console.log(failed ? `\n${failed} test(s) failed` : '\nAll tests passed');
process.exit(failed ? 1 : 0);
