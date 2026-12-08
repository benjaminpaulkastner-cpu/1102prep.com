/* A small local stand-in for the parts of Firebase the live game uses, for tests only.
   live.js uses it when the page runs on localhost with ?fb=http://localhost:PORT (see the top of live.js).

   It covers: anonymous sign-up and token refresh (/auth/v1, /token/v1), and Realtime Database REST under
   /db: GET, PUT, PATCH (including "a/b" keys), DELETE, print=silent, {".sv":"timestamp"}, and streaming
   with EventSource (put events and keep-alive).
   It does NOT enforce firebase/database.rules.json, except that a new game can't overwrite another
   host's game. Rules are tested against real Firebase, not here. */
import { randomBytes } from 'node:crypto';

/* Returns { handle(req, res), stats, data(), close() }. handle() answers requests under /auth/v1, /token/v1
   and /db, and returns false for anything else, so it can share a server (and an origin) with the app's
   pages: the live page's Content-Security-Policy only lets it connect to its own origin and Firebase. */
export function createFirebaseStandin() {
  let root = null;
  const tokens = new Map();   /* idToken -> uid */
  const refresh = new Map();  /* refreshToken -> uid */
  const streams = new Set();  /* { path, res } */
  const stats = { writes: 0, streamsOpened: 0, signUps: 0 };

  const parts = p => p.split('/').filter(Boolean);
  const getAt = p => { let o = root; for (const k of parts(p)) { if (!o || typeof o !== 'object') return null; o = o[k]; } return o === undefined ? null : o; };
  const clean = v => { /* drop nulls and empty objects, as Firebase does; lists come back as arrays, as from Firebase */
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) { const a = v.map(clean); return a.some(x => x !== null && x !== undefined) ? a : null; }
    const out = {};
    for (const [k, x] of Object.entries(v)) { const c = clean(x); if (c !== null && c !== undefined && !(typeof c === 'object' && !Object.keys(c).length)) out[k] = c; }
    return Object.keys(out).length ? out : null;
  };
  const setAt = (p, v) => {
    const ks = parts(p);
    if (!ks.length) { root = clean(v); return; }
    if (!root || typeof root !== 'object') root = {};
    let o = root;
    for (const k of ks.slice(0, -1)) { if (!o[k] || typeof o[k] !== 'object') o[k] = {}; o = o[k]; }
    o[ks[ks.length - 1]] = v;
    root = clean(root);
  };
  const sv = v => {
    if (v && typeof v === 'object') {
      if (v['.sv'] === 'timestamp' && Object.keys(v).length === 1) return Date.now();
      const out = Array.isArray(v) ? [] : {};
      for (const [k, x] of Object.entries(v)) out[k] = sv(x);
      return out;
    }
    return v;
  };
  const send = (res, ev, data) => res.write(`event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`);
  const related = (a, b) => a === b || !a || !b || a.startsWith(b + '/') || b.startsWith(a + '/');
  const notify = p => {
    stats.writes++;
    for (const s of streams) if (related(s.path, p)) send(s.res, 'put', { path: '/', data: getAt(s.path) });
  };

  const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,PUT,PATCH,POST,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
  const json = (res, code, body) => { res.writeHead(code, { ...cors, 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const issue = uid => {
    const id = 'id-' + randomBytes(12).toString('hex'), rt = 'rt-' + randomBytes(12).toString('hex');
    tokens.set(id, uid); refresh.set(rt, uid);
    return { id, rt };
  };

  const handle = (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!/^\/(auth\/v1|token\/v1|db)\//.test(url.pathname)) return false;
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      if (url.pathname === '/auth/v1/accounts:signUp') {
        const uid = 'u' + randomBytes(10).toString('hex'), t = issue(uid);
        stats.signUps++;
        return json(res, 200, { localId: uid, idToken: t.id, refreshToken: t.rt, expiresIn: '3600' });
      }
      if (url.pathname === '/token/v1/token') {
        const rt = new URLSearchParams(body).get('refresh_token'), uid = refresh.get(rt);
        if (!uid) return json(res, 400, { error: { message: 'INVALID_REFRESH_TOKEN' } });
        const t = issue(uid);
        return json(res, 200, { id_token: t.id, refresh_token: t.rt, expires_in: '3600', user_id: uid });
      }
      const m = url.pathname.match(/^\/db\/?(.*?)\.json$/);
      if (!m) return json(res, 404, { error: 'not found' });
      const path = parts(decodeURIComponent(m[1])).join('/');
      const uid = tokens.get(url.searchParams.get('auth'));
      if (!uid) return json(res, 401, { error: 'Permission denied' });
      const silent = url.searchParams.get('print') === 'silent';
      const reply = v => (silent ? (res.writeHead(204, cors), res.end()) : json(res, 200, v));

      if (req.method === 'GET' && /text\/event-stream/.test(req.headers.accept || '')) {
        res.writeHead(200, { ...cors, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        const s = { path, res };
        streams.add(s); stats.streamsOpened++;
        send(res, 'put', { path: '/', data: getAt(path) });
        const ka = setInterval(() => send(res, 'keep-alive', null), 25000);
        res.on('close', () => { clearInterval(ka); streams.delete(s); }); /* (req 'close' fires once the request is read) */
        return;
      }
      let data = null;
      if (body) { try { data = JSON.parse(body); } catch (e) { return json(res, 400, { error: 'Invalid data' }); } }
      if (req.method === 'GET') return json(res, 200, getAt(path));
      if (req.method === 'PUT') {
        /* the one rule enforced here: a host can't take over another host's game code */
        const ks = parts(path);
        if (ks.length === 2 && ks[0] === 'games') { const g = getAt(path); if (g && g.hostUid !== uid) return json(res, 401, { error: 'Permission denied' }); }
        const v = sv(data); setAt(path, v); notify(path); return reply(getAt(path) ?? v);
      }
      if (req.method === 'PATCH') {
        const v = sv(data || {});
        for (const [k, x] of Object.entries(v)) setAt(path + '/' + k, x);
        notify(path); return reply(v);
      }
      if (req.method === 'DELETE') { setAt(path, null); notify(path); return reply(null); }
      return json(res, 405, { error: 'method' });
    });
    return true;
  };

  return {
    handle, stats,
    data: () => root,
    close: () => { for (const s of streams) s.res.end(); streams.clear(); }
  };
}
