// Team alerts for the always-on agent: Slack incoming webhook and/or Telegram bot.
// Both are optional and configured only through environment variables, never from post or news text.
import { loadEnvFile } from '../../xApi.mjs';

const TIMEOUT_MS = 10_000;

/** Which alert channels are configured (names only, never the secrets). */
export function alertChannels(rootDir = process.cwd()) {
  const env = loadEnvFile(rootDir);
  const out = [];
  if (env.SLACK_WEBHOOK_URL) out.push('slack');
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) out.push('telegram');
  return out;
}

// Alerts are plain text: strip markup characters a post could use to fake links or mentions.
function plain(text, max) {
  return String(text || '').replace(/[<>]/g, '').replace(/@(channel|here|everyone)\b/gi, '$1').slice(0, max);
}

/**
 * Send one alert to every configured channel. Never throws; returns the channels that accepted it.
 * @param {{ title: string, text: string, url?: string }} alert
 */
export async function sendAlert({ title, text, url }, { rootDir = process.cwd(), fetchImpl = fetch } = {}) {
  const env = loadEnvFile(rootDir);
  const body = `${plain(title, 200)}\n${plain(text, 3000)}${url && /^https:\/\//.test(url) ? `\n${url}` : ''}`;
  const sent = [];
  const attempts = [];
  if (env.SLACK_WEBHOOK_URL) {
    attempts.push(['slack', () => fetchImpl(env.SLACK_WEBHOOK_URL, {
      method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: body, unfurl_links: false }),
    })]);
  }
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    attempts.push(['telegram', () => fetchImpl(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: body, disable_web_page_preview: true }),
    })]);
  }
  for (const [name, send] of attempts) {
    try {
      const res = await send();
      if (res.ok) sent.push(name);
    } catch {
      // A failed alert must never stop the agent; the decision is still stored and shown on the Agent page.
    }
  }
  return sent;
}
