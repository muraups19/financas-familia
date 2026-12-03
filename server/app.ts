import { createServer, type Server } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, resolve } from 'node:path';
import type { DB } from './db.ts';
import { buildRouter, SESSION_COOKIE } from './routes.ts';
import { parseCookies, readJson, sendJson, errorToResponse, SECURITY_HEADERS, HttpError, type Ctx } from './http.ts';
import { userFromToken } from './auth.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.txt': 'text/plain',
};

export function createApp(db: DB, opts: { staticDir?: string } = {}): Server {
  const { pub, priv } = buildRouter(db);
  const staticDir = opts.staticDir ? resolve(opts.staticDir) : null;

  return createServer(async (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const url = new URL(req.url ?? '/', 'http://localhost');
    const path = url.pathname;
    const method = req.method ?? 'GET';

    if (path.startsWith('/api/')) {
      try {
        // CSRF defence: state-changing requests must carry a header browsers never add cross-site
        if (method !== 'GET' && req.headers['x-requested-with'] !== 'fetch') throw new HttpError(403, 'Requisição recusada');
        const cookies = parseCookies(req.headers.cookie);
        const ctxBase = { req, res, query: url.searchParams, cookies, ip: req.socket.remoteAddress ?? '' };
        const pm = pub.match(method, path);
        if (pm) {
          const body = await readJson(req);
          return sendJson(res, 200, await pm.handler({ ...ctxBase, params: pm.params, body } as Ctx));
        }
        const m = priv.match(method, path);
        if (!m) throw new HttpError(404, 'Rota não encontrada');
        const user = userFromToken(db, cookies[SESSION_COOKIE]);
        if (!user) throw new HttpError(401, 'Sessão expirada. Entre novamente.');
        const body = await readJson(req);
        const handler = m.handler as unknown as (c: Ctx, hh: number, u: typeof user) => unknown;
        return sendJson(res, 200, await handler({ ...ctxBase, params: m.params, body } as Ctx, user.householdId, user));
      } catch (err) {
        const { status, body } = errorToResponse(err);
        return sendJson(res, status, body);
      }
    }

    if (!staticDir) { res.writeHead(404).end('Not found'); return; }
    try {
      let file = normalize(join(staticDir, decodeURIComponent(path)));
      if (!file.startsWith(staticDir)) { res.writeHead(403).end(); return; }
      let s = await stat(file).catch(() => null);
      if (!s || s.isDirectory()) { file = join(staticDir, 'index.html'); s = await stat(file); }
      const ext = extname(file);
      const immutable = file.includes(`${join(staticDir, 'assets')}`);
      res.writeHead(200, {
        'Content-Type': MIME[ext] ?? 'application/octet-stream',
        'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
      });
      res.end(await readFile(file));
    } catch {
      res.writeHead(404).end('Not found');
    }
  });
}
