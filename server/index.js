import http from 'node:http'; import fs from 'node:fs'; import { execFile } from 'node:child_process'; import { promisify } from 'node:util';
import pg from 'pg';
import { LINES, lineStates } from './classify.js'; import { isRunning, jlm } from './hours.js';
import { LABEL, SCHEMA, SETS, COLUMNS, BadRequest, parse, csv, savePoll, saveState } from './history.js'; import { handle } from './mcp.js'; import { LIMITS, client, take } from './limit.js';
const run = promisify(execFile);
const SRC = 'https://api.cfir.co.il/update_massages/list/', OFFICIAL = 'https://cfir.co.il/updates';
const SITE = process.env.XHOSTD_URL || 'https://hakala-now-zomerg.xhostd.app';
const META = { L1: ['נווה יעקב - הדסה עין כרם', '#D8232A'], L3: ['שער שכם - מלחה', '#F2B21B'], L4: ['הטורים - גילה', '#3FAE5A'] };
const STALE = 10 * 6e4;
let messages = null, okAt = 0, lastErr = null, prev = {};
const db = process.env.DATABASE_URL ? new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 }) : null;
db?.on('error', e => console.error('db', e.message));

function status(now = new Date()) {
  const fresh = messages && now - okAt < STALE, running = isRunning(now);
  const st = fresh ? lineStates(messages, jlm(now).ymd) : null;
  return {
    updatedAt: okAt || null, source: OFFICIAL, running,
    lines: LINES.map(id => {
      const s = st?.[id], state = !fresh ? 'unknown' : !running ? 'closed' : s.state;
      return { id, name: META[id][0], color: META[id][1], state, label: LABEL[state], message: s?.message || null, planned: s?.planned || null, url: `${SITE}/#${id}` };
    }),
  };
}
async function poll() {
  try {
    const r = await fetch(SRC, { headers: { 'user-agent': `hakala-now/1.0 (+${SITE})`, accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    if (!Array.isArray(j) || !j.length || !('routine' in j[0]) || !('active' in j[0])) throw new Error('unexpected format');
    messages = j; okAt = Date.now(); if (lastErr) console.log('source recovered'); lastErr = null;
  } catch (e) { lastErr = String(e.message); console.error('source', lastErr, e.cause?.code || ''); }
  for (const l of status().lines) if (prev[l.id] !== l.state) {
    prev[l.id] = l.state; console.log('state', l.id, l.state);
    if (db) await saveState(db, l.id, l.state, l.message?.title || null).catch(e => { delete prev[l.id]; console.error('log', e.message); });
  }
  if (db) await savePoll(db, messages, !lastErr).then(n => n && console.log('archived', n)).catch(e => console.error('archive', e.message));
}
// The signing key is created once, kept in this project's database, and locked with the SIGNING_PASS secret.
let apk = null;
async function signApk() {
  const pass = process.env.SIGNING_PASS; if (!db || !pass) throw new Error('no database or SIGNING_PASS');
  const get = async () => (await db.query("select data from app_keys where name='release'")).rows[0]?.data;
  const ks = '/tmp/release.p12', env = { ...process.env, KP: pass }; let data = await get();
  if (!data) {
    fs.rmSync(ks, { force: true });
    await run('keytool', ['-genkeypair', '-keystore', ks, '-storetype', 'PKCS12', '-storepass:env', 'KP', '-alias', 'release', '-keyalg', 'RSA', '-keysize', '3072', '-validity', '12000', '-dname', 'CN=hakala-now'], { env });
    await db.query("insert into app_keys(name,data) values('release',$1) on conflict do nothing", [fs.readFileSync(ks)]);
    data = await get(); console.log('signing key created');
  }
  fs.writeFileSync(ks, data, { mode: 0o600 });
  await run('java', ['-Xmx128m', '-jar', '/app/apksigner.jar', 'sign', '--ks', ks, '--ks-pass', 'env:KP', '--out', '/tmp/app.apk', '/app/unsigned.apk'], { env });
  const { stdout } = await run('java', ['-Xmx128m', '-jar', '/app/apksigner.jar', 'verify', '--print-certs', '--min-sdk-version', '26', '/tmp/app.apk']);
  fs.rmSync(ks, { force: true }); apk = fs.readFileSync('/tmp/app.apk');
  console.log('apk signed', apk.length, stdout.match(/SHA-256 digest: (\w+)/)?.[1]);
}
const file = f => fs.readFileSync(new URL('../public/' + f, import.meta.url)), page = file('index.html'), dataPage = file('data.html');
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-expose-headers': 'ratelimit-limit, ratelimit-remaining, ratelimit-reset, retry-after', 'access-control-allow-headers': 'content-type, accept, authorization, mcp-protocol-version, mcp-session-id, last-event-id' };
async function body(req) { let n = 0; const b = []; for await (const c of req) { if ((n += c.length) > 65536) throw new BadRequest('body too large'); b.push(c); } return Buffer.concat(b).toString(); }
const send = (res, code, type, body, h = {}) => { res.writeHead(code, { 'content-type': type, 'x-content-type-options': 'nosniff', ...h }); res.end(body); };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname, J = 'application/json; charset=utf-8';
  try {
    const kind = p === '/api/status' ? 'status' : p === '/mcp' ? 'mcp' : /^\/api\/(log|history\/)/.test(p) ? 'data' : null, who = client(req.headers['x-forwarded-for']);
    if (kind && req.method !== 'OPTIONS') {
      const t = take(kind, who, u.searchParams.get('format') === 'csv' ? 5 : 1);
      res.setHeader('ratelimit-limit', t.limit); res.setHeader('ratelimit-remaining', t.remaining); res.setHeader('ratelimit-reset', t.reset);
      if (!t.ok) return send(res, 429, J, JSON.stringify({ error: `Too many requests. Try again in ${t.reset} seconds.` }), { ...CORS, 'retry-after': t.reset, 'cache-control': 'no-store' });
    }
    if (p === '/api/limits') return send(res, 200, J, JSON.stringify({ per_minute: LIMITS, csv_counts_as: 5, you: who }), { ...CORS, 'cache-control': 'no-store' });
    if (p === '/') return send(res, 200, 'text/html; charset=utf-8', page, { 'cache-control': 'max-age=60' });
    if (p === '/api/status') return send(res, 200, J, JSON.stringify(status()), { 'cache-control': 'public, max-age=10', 'access-control-allow-origin': '*' });
    if (req.method === 'OPTIONS') return send(res, 204, 'text/plain', '', CORS);
    if (p === '/data') return send(res, 200, 'text/html; charset=utf-8', dataPage, { 'cache-control': 'max-age=60' });
    const set = p === '/api/log' ? 'status' : /^\/api\/history\/(status|messages|coverage)$/.exec(p)?.[1];
    if (set) {
      if (!db) return send(res, 503, J, '{"error":"archive not available"}', CORS);
      const q = Object.fromEntries(u.searchParams), asCsv = q.format === 'csv', o = parse(asCsv ? { limit: 50000, ...q } : q, asCsv ? 50000 : 5000);
      const rows = await SETS[set](db, o), h = { ...CORS, 'cache-control': 'public, max-age=60' };
      if (asCsv) return send(res, 200, 'text/csv; charset=utf-8', csv(COLUMNS[set], rows), { ...h, 'content-disposition': `attachment; filename="hakala-now-${set}.csv"` });
      return send(res, 200, J, JSON.stringify({ source: OFFICIAL, timezone: 'Asia/Jerusalem', limit: o.limit, offset: o.offset, more: rows.length === o.limit, rows }), h);
    }
    if (p === '/mcp') {
      if (req.method !== 'POST') return send(res, 405, J, '{"error":"use POST"}', { ...CORS, allow: 'POST, OPTIONS' });
      let msg; const raw = await body(req);
      try { msg = JSON.parse(raw); } catch { return send(res, 400, J, '{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}', CORS); }
      const out = await handle(msg, { db, status });
      return out ? send(res, 200, J, JSON.stringify(out), CORS) : send(res, 202, 'text/plain', '', CORS);
    }
    if (p === '/healthz') return send(res, 200, J, JSON.stringify({ okAt, lastErr, apk: apk?.length || 0 }));
    if (p === '/widget.png') return send(res, 200, 'image/png', fs.readFileSync('/app/widget.png'), { 'cache-control': 'max-age=3600' });
    if (p === '/hakala-now.apk') return apk ? send(res, 200, 'application/vnd.android.package-archive', apk, { 'content-disposition': 'attachment; filename="hakala-now.apk"', 'cache-control': 'no-cache' }) : send(res, 503, 'text/plain; charset=utf-8', 'הקובץ עוד לא מוכן, נסו שוב בעוד דקה');
    send(res, 404, 'text/plain; charset=utf-8', 'לא נמצא');
  } catch (e) { if (e instanceof BadRequest) return send(res, 400, J, JSON.stringify({ error: e.message }), CORS); console.error(p, e.message); send(res, 500, 'text/plain', 'error'); }
}).listen(process.env.XHOSTD_HTTP_PORT || 8080, '0.0.0.0');
try {
  await db?.query(SCHEMA);
  for (const r of (await db?.query('select distinct on (line) line,state from status_log order by line,id desc'))?.rows || []) prev[r.line] = r.state;
} catch (e) { console.error('db init', e.message); }
const EVERY = 30000; // how often Cfir is checked
(async function loop() { const t = Date.now(); await poll().catch(e => console.error('poll', e.message)); setTimeout(loop, Math.max(5000, EVERY - (Date.now() - t))); })();
signApk().catch(e => console.error('sign', String(e.message).slice(0, 300)));
