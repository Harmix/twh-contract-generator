/* Локальный запуск всего прототипа без Vercel и Neon: статика, функции из api/ и Postgres
 * в памяти (PGlite). Запуск: npm run dev, затем http://localhost:4173/deal/
 * Данные живут, пока работает процесс. Этот же сервер использует verify-api.mjs. */
import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { PGlite } from '@electric-sql/pglite';
const require = createRequire(import.meta.url);
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const L = require('./api/_lib.js');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain', '.xml': 'application/xml' };

export async function startServer(port) {
  const db = new PGlite();
  const query = async (text, params) => (await db.query(text, params || [])).rows;
  await require('./db/migrate.js').apply(query);
  await require('./db/migrate.js').apply(query);   // схема обязана переживать повторный запуск
  L.setQuery(query);
  const server = http.createServer(async (req, res) => {
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/api/health') return L.send(res, 200, { ok: true, db: 'pglite' });
    if (p.startsWith('/api/')) {
      const f = [p + '.js', p + '/index.js'].map(x => path.join(ROOT, x)).find(x => x.startsWith(ROOT + '/api/') && !path.basename(x).startsWith('_') && fs.existsSync(x));
      return f ? require(f)(req, res) : L.send(res, 404, { error: 'not_found' });
    }
    let f = path.join(ROOT, p);
    if (f.startsWith(ROOT) && fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || /node_modules|\/\./.test(f.slice(ROOT.length))) { res.statusCode = 404; return res.end('not found'); }
    res.setHeader('Content-Type', (TYPES[path.extname(f)] || 'application/octet-stream') + '; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    fs.createReadStream(f).pipe(res);
  });
  await new Promise(ok => server.listen(port || 0, '127.0.0.1', ok));
  return { url: 'http://localhost:' + server.address().port, query, close: async () => { server.closeAllConnections(); server.close(); await db.close(); } };
}
if (process.argv[1] === fileURLToPath(import.meta.url)) startServer(Number(process.env.PORT) || 4173).then(s => console.log(s.url + '/deal/'));
