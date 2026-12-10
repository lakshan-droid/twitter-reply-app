// Lists the models your OPENLEDGER_API_KEY can use, so you can set
// OPENLEDGER_REPLY_MODEL / OPENLEDGER_JUDGE_MODEL in .env.
// Run from the repo root: node scripts/openledger-models.mjs
import { loadEnvFile } from '../backend/xApi.mjs';
import { OPENLEDGER_BASE_URL } from '../backend/engine/ai/replies.mjs';

const env = loadEnvFile(process.cwd());
if (!env.OPENLEDGER_API_KEY) {
  console.error('OPENLEDGER_API_KEY is not set in .env');
  process.exit(1);
}
const base = String(env.OPENLEDGER_BASE_URL || OPENLEDGER_BASE_URL).replace(/\/+$/, '');
const res = await fetch(`${base}/models`, { headers: { Authorization: `Bearer ${String(env.OPENLEDGER_API_KEY).trim()}` } });
const data = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(`HTTP ${res.status}:`, data?.error?.message || data);
  process.exit(1);
}
for (const m of data.data || []) console.log(m.id);
