import http from 'node:http'; import fs from 'node:fs'; import { execFile } from 'node:child_process'; import { promisify } from 'node:util';
import pg from 'pg';
import { LINES, lineStates } from './classify.js'; import { isRunning, jlm } from './hours.js';
const run = promisify(execFile);
const SRC = 'https://api.cfir.co.il/update_massages/list/', OFFICIAL = 'https://cfir.co.il/updates';
const SITE = process.env.XHOSTD_URL || 'https://hakala-now-zomerg.xhostd.app';
const META = { L1: ['נווה יעקב - הדסה עין כרם', '#D8232A'], L3: ['שער שכם - מלחה', '#F2B21B'], L4: ['הטורים - גילה', '#3FAE5A'] };
const LABEL = { ok: 'סדיר', partial: 'שירות חלקי', down: 'מושבת', closed: 'אין שירות כעת', unknown: 'לא ידוע' };
const STALE = 10 * 6e4;
let messages = null, okAt = 0, lastErr = null, prev = {};
const db = process.env.DATABASE_URL ? new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 }) : null;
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
    db?.query('insert into status_log(line,state,title) select $1::text,$2::text,$3::text where $2::text is distinct from (select state from status_log where line=$1::text order by id desc limit 1)', [l.id, l.state, l.message?.title || null]).catch(e => console.error('log', e.message));
  }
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
const page = fs.readFileSync(new URL('../public/index.html', import.meta.url));
const send = (res, code, type, body, h = {}) => { res.writeHead(code, { 'content-type': type, 'x-content-type-options': 'nosniff', ...h }); res.end(body); };
http.createServer(async (req, res) => {
  const p = new URL(req.url, 'http://x').pathname, J = 'application/json; charset=utf-8';
  try {
    if (p === '/') return send(res, 200, 'text/html; charset=utf-8', page, { 'cache-control': 'max-age=60' });
    if (p === '/api/status') return send(res, 200, J, JSON.stringify(status()), { 'cache-control': 'public, max-age=30', 'access-control-allow-origin': '*' });
    if (p === '/api/log') return send(res, 200, J, JSON.stringify(db ? (await db.query('select at,line,state,title from status_log order by id desc limit 200')).rows : []), { 'cache-control': 'max-age=60' });
    if (p === '/healthz') return send(res, 200, J, JSON.stringify({ okAt, lastErr, apk: apk?.length || 0 }));
    if (p === '/widget.png') return send(res, 200, 'image/png', fs.readFileSync('/app/widget.png'), { 'cache-control': 'max-age=3600' });
    if (p === '/hakala-now.apk') return apk ? send(res, 200, 'application/vnd.android.package-archive', apk, { 'content-disposition': 'attachment; filename="hakala-now.apk"', 'cache-control': 'no-cache' }) : send(res, 503, 'text/plain; charset=utf-8', 'הקובץ עוד לא מוכן, נסו שוב בעוד דקה');
    send(res, 404, 'text/plain; charset=utf-8', 'לא נמצא');
  } catch (e) { console.error(p, e.message); send(res, 500, 'text/plain', 'error'); }
}).listen(process.env.XHOSTD_HTTP_PORT || 8080, '0.0.0.0');
try {
  await db?.query('create table if not exists status_log(id bigserial primary key, at timestamptz not null default now(), line text not null, state text not null, title text); create table if not exists app_keys(name text primary key, data bytea not null)');
  for (const r of (await db?.query('select distinct on (line) line,state from status_log order by line,id desc'))?.rows || []) prev[r.line] = r.state;
} catch (e) { console.error('db init', e.message); }
await poll(); setInterval(poll, 60000);
signApk().catch(e => console.error('sign', String(e.message).slice(0, 300)));
