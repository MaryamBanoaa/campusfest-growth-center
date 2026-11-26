/** Serverless entry (Vercel): tells the app whether a server-side AI key is configured. Never returns the key. */
import { getStatus } from '../../server/copilot';

export default function handler(_req: any, res: any): void {
  res.setHeader('cache-control', 'no-store');
  res.status(200).json(getStatus());
}
