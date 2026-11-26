/** Serverless entry (Vercel) for the copilot model proxy. Same handler as the local server. */
import { handleChat } from '../../server/copilot';

export const config = { maxDuration: 60 };

export default async function handler(req: any, res: any): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed' });
    return;
  }
  let body: unknown = req.body;
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch {
      body = null;
    }
  }
  const client = String(req.headers?.['x-forwarded-for'] ?? req.socket?.remoteAddress ?? 'unknown').split(',')[0].trim();
  const out = await handleChat(body, client);
  res.setHeader('cache-control', 'no-store');
  res.status(out.status).json(out.body);
}
