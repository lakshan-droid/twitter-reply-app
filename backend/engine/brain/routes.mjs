// /api/engine/brain/*: "Talk to the Brain". Every route is Admin only; sign-in is checked by the engine handler.
import { aiConfigured, httpError } from '../ai/replies.mjs';
import { tagPosts } from '../learning/postTypes.mjs';
import { workerStatus } from '../routes.mjs';
import { askBrain, brainUsageToday, chatMessages, newChat } from './chat.mjs';
import { addNote, deleteNote, listNotes, updateNote } from './notes.mjs';
import { learningSummary } from './tools.mjs';

export async function handleBrainRequest(req, res, { user, url, readJsonBody, sendJson, rootDir = process.cwd() }) {
  const p = url.pathname.slice('/api/engine/brain/'.length);
  const m = req.method;
  try {
    if (!user) throw httpError(401, 'Sign in required');
    if (user.role !== 'Admin') throw httpError(403, 'Only Admins can talk to the brain.');
    if (p === 'overview' && m === 'GET') {
      const [configured, learning, notes, messages, usage, worker] = await Promise.all([aiConfigured(rootDir), learningSummary(rootDir),
        listNotes(rootDir), chatMessages(user, rootDir), brainUsageToday(rootDir), workerStatus(rootDir)]);
      return sendJson(res, 200, { configured, learning, notes, messages, usage, workerAlive: worker.alive });
    }
    if (p === 'chat' && m === 'POST') {
      const messages = await askBrain((await readJsonBody(req))?.message, user, rootDir);
      return sendJson(res, 200, { messages, usage: await brainUsageToday(rootDir) });
    }
    if (p === 'chat/new' && m === 'POST') {
      await newChat(user, rootDir);
      return sendJson(res, 200, { ok: true });
    }
    if (p === 'understand' && m === 'POST') {
      if (!(await aiConfigured(rootDir))) throw httpError(400, 'No AI key is configured on the server.');
      return sendJson(res, 200, await tagPosts({ limit: 60 }, rootDir));
    }
    if (p === 'notes' && m === 'POST') return sendJson(res, 200, { note: await addNote(await readJsonBody(req), user, rootDir) });
    const id = Number(p.match(/^notes\/(\d{1,15})$/)?.[1]);
    if (id && m === 'PATCH') return sendJson(res, 200, { note: await updateNote(id, await readJsonBody(req), user, rootDir) });
    if (id && m === 'DELETE') {
      await deleteNote(id, user, rootDir);
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 404, { error: 'Not found' });
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    if (status >= 500 && err?.code !== 'ENGINE_NOT_CONFIGURED') console.error('[brain]', err);
    return sendJson(res, status, { error: err?.message || 'Brain request failed', ...(err?.code ? { code: err.code } : {}) });
  }
}
