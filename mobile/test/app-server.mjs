/* Serves mobile/www the way the iOS app does (Capacitor's CapacitorRouter): a path with a file extension
   is that file, and any path without one is index.html. Tests only.
   `extra` (optional) gets each request first and returns true if it answered it; the tests pass the
   Firebase stand-in here so it shares the pages' origin. */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.map': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };

export function startAppServer(dir, extra, port = 0) {
  const log = [];
  const server = createServer(async (req, res) => {
    if (extra && extra(req, res)) return;
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.split('/').includes('..')) { res.writeHead(400); return res.end(); }
    const file = extname(path) ? path : '/index.html';
    log.push({ path, file });
    try {
      const body = await readFile(join(dir, normalize(file)));
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(body);
    } catch (e) { res.writeHead(404); res.end('not found'); }
  });
  return new Promise(resolve => server.listen(port, () => {
    const p = server.address().port;
    resolve({ url: `http://localhost:${p}`, port: p, log, close: () => { server.closeAllConnections?.(); return new Promise(r => server.close(r)); } });
  }));
}
