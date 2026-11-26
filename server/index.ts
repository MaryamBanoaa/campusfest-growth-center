/**
 * Production server: serves the built app and the copilot endpoints. No framework, no database.
 *   npm run build && npm start        -> http://localhost:8787
 *   tsx server/index.ts --api-only    -> API only (used by `npm run dev`, where Vite serves the app)
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getStatus, handleChat } from './copilot';

const here = fileURLToPath(new URL('.', import.meta.url));
const root = resolve(here, '..');
try {
  // Optional local .env (never committed). Hosting platforms inject environment variables themselves.
  if (existsSync(join(root, '.env'))) (process as any).loadEnvFile?.(join(root, '.env'));
} catch {
  /* ignore a malformed .env */
}

const dist = join(root, 'dist');
const apiOnly = process.argv.includes('--api-only');
const port = Number(process.env.PORT) || 8787;
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.map': 'application/json',
};

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(text);
}

function readJson(req: IncomingMessage, limit = 2_000_000): Promise<unknown> {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolveBody(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
      } catch {
        reject(new Error('invalid json'));
      }
    });
    req.on('error', reject);
  });
}

const clientOf = (req: IncomingMessage) => String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? 'unknown').split(',')[0].trim();

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (url.pathname === '/api/copilot/status' && req.method === 'GET') return send(res, 200, getStatus());
    if (url.pathname === '/api/copilot/chat' && req.method === 'POST') {
      let body: unknown;
      try {
        body = await readJson(req);
      } catch (e) {
        return send(res, (e as Error).message === 'too large' ? 413 : 400, { error: 'Request body could not be read.', kind: 'bad_request' });
      }
      const out = await handleChat(body, clientOf(req));
      return send(res, out.status, out.body);
    }
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
    if (apiOnly) return send(res, 404, { error: 'API-only mode: the app is served by Vite on its own port.' });

    // Static files with a traversal guard; unknown paths fall back to the app shell.
    const rel = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    let file = join(dist, rel);
    if (!file.startsWith(dist) || !existsSync(file) || statSync(file).isDirectory()) file = join(dist, 'index.html');
    if (!existsSync(file)) {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
      return void res.end('The app has not been built yet. Run: npm run build');
    }
    const ext = extname(file);
    res.writeHead(200, {
      'content-type': MIME[ext] ?? 'application/octet-stream',
      'cache-control': file.includes(`${join(dist, 'assets')}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    createReadStream(file).pipe(res);
  } catch (e) {
    console.error('[server] error', e);
    if (!res.headersSent) send(res, 500, { error: 'Server error' });
  }
});

server.listen(port, () => {
  const s = getStatus();
  console.log(`Growth Center ${apiOnly ? 'API' : 'app'} on http://localhost:${port}`);
  console.log(s.configured ? `Copilot: ${s.provider} (${s.model})` : 'Copilot: no AI key configured. Set GEMINI_API_KEY or ANTHROPIC_API_KEY (see .env.example), or paste a key in the copilot panel.');
});
