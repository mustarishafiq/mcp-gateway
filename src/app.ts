import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { api } from './api.js';
import { config } from './config.js';
import { pool } from './db.js';
import { UserError } from './errors.js';
import { mcp } from './mcp.js';
import { oauth } from './oauth.js';

const dir = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  app.use((req, res, next) => {
    res.set({
      'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'",
      ...(config.secureCookies ? { 'strict-transport-security': 'max-age=31536000' } : {}),
    });
    // Browser-based MCP clients need CORS. These routes use tokens, not cookies.
    if (/^\/(mcp\/|token$|register$|revoke$|\.well-known\/)/.test(req.path)) {
      res.set({ 'access-control-allow-origin': '*', 'access-control-expose-headers': 'www-authenticate, mcp-session-id, retry-after' });
      if (req.method === 'OPTIONS') {
        res.set({ 'access-control-allow-methods': 'GET, POST, DELETE', 'access-control-allow-headers': 'authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id' });
        return void res.status(204).end();
      }
    }
    next();
  });

  app.get('/healthz', async (_req, res) => { await pool.query('select 1'); res.json({ ok: true }); });
  app.use(oauth);
  app.use(mcp);
  app.use('/api', api);
  for (const font of ['gabarito', 'onest']) app.use('/fonts', express.static(dir(`../node_modules/@fontsource-variable/${font}/files`), { maxAge: '30d' }));
  app.get('/tv', (_req, res) => { res.sendFile(dir('../public/tv.html')); });
  app.use(express.static(dir('../public')));
  app.use((_req, res) => { res.status(404).type('text').send('Not found'); });

  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof UserError) return void res.status(err.status).json({ error: err.message });
    if (err?.type === 'entity.too.large') return void res.status(413).json({ error: 'Request is too large.' });
    if (err?.type === 'entity.parse.failed') return void res.status(400).json({ error: 'Invalid JSON.' });
    console.error(err);
    res.status(500).json({ error: 'Internal error. Check the server log.' });
  });
  return app;
}
