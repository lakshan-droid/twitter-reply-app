import { handleXApiRequest } from '../backend/server.mjs';

export default async function handler(req, res) {
  const handled = await handleXApiRequest(req, res);
  if (!handled && !res.writableEnded) {
    res.statusCode = 404;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'API route not found' }));
  }
}
