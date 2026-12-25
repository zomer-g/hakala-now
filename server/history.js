// Keeps every version of every notice and serves the archive. Nothing is ever overwritten.
import { createHash } from 'node:crypto';
import { LINES, impact } from './classify.js';
export const LABEL = { ok: 'סדיר', partial: 'שירות חלקי', down: 'מושבת', closed: 'אין שירות כעת', unknown: 'לא ידוע' };
export const SCHEMA = `create table if not exists status_log(id bigserial primary key, at timestamptz not null default now(), line text not null, state text not null, title text);
create table if not exists app_keys(name text primary key, data bytea not null);
create table if not exists message_versions(id bigserial primary key, seen_at timestamptz not null default now(), cfir_id int not null, published_at timestamptz, line text, active bool not null, routine bool not null, routine_at timestamptz, present bool not null default true, hash text not null, raw jsonb not null);
create index if not exists message_versions_cfir on message_versions(cfir_id, id desc);
create table if not exists polls_daily(day date primary key, ok int not null default 0, failed int not null default 0);`;
// Cfir writes "24/12/2026 17:24" and "24-12-2026 17:49", in Israel time.
export const toLocal = s => { const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4}) (\d{1,2}):(\d{2})/.exec(s || ''); return m ? `${m[3]}-${m[2].padStart(2, 0)}-${m[1].padStart(2, 0)} ${m[4].padStart(2, 0)}:${m[5]}` : null; };
const TZ = "at time zone 'Asia/Jerusalem'";
const local = c => `to_char(${c} ${TZ},'YYYY-MM-DD HH24:MI')`;
const iso = v => v == null ? null : new Date(v).toISOString();

export async function savePoll(db, messages, ok) {
  await db.query(`insert into polls_daily(day,ok,failed) values((now() ${TZ})::date,$1::int,$2::int) on conflict(day) do update set ok=polls_daily.ok+excluded.ok, failed=polls_daily.failed+excluded.failed`, [ok ? 1 : 0, ok ? 0 : 1]);
  if (!ok) return 0;
  const last = new Map((await db.query('select distinct on (cfir_id) cfir_id,hash,present from message_versions order by cfir_id,id desc')).rows.map(r => [r.cfir_id, r]));
  let n = 0;
  for (const m of messages) {
    const raw = JSON.stringify(m), hash = createHash('sha256').update(raw).digest('hex'), was = last.get(m.id);
    last.delete(m.id);
    if (was?.present && was.hash === hash) continue;
    await db.query(`insert into message_versions(cfir_id,published_at,line,active,routine,routine_at,hash,raw) values($1::int,$2::timestamp ${TZ},$3::text,$4::bool,$5::bool,$6::timestamp ${TZ},$7::text,$8::jsonb)`,
      [m.id, toLocal(m.timestamp), m.line || null, !!m.active, !!m.routine, toLocal(m.routine_timestamp), hash, raw]);
    n++;
  }
  for (const [id, r] of last) if (r.present) { // no longer in Cfir's list
    await db.query('insert into message_versions(cfir_id,published_at,line,active,routine,routine_at,present,hash,raw) select cfir_id,published_at,line,active,routine,routine_at,false,hash,raw from message_versions where cfir_id=$1::int order by id desc limit 1', [id]);
    n++;
  }
  return n;
}
export async function saveState(db, line, state, title) {
  await db.query('insert into status_log(line,state,title) select $1::text,$2::text,$3::text where $2::text is distinct from (select state from status_log where line=$1::text order by id desc limit 1)', [line, state, title]);
}

export class BadRequest extends Error {}
export function parse(q, max) {
  const day = k => { const v = q[k]; if (v == null || v === '') return null; if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || new Date(v + 'T00:00Z').toJSON()?.slice(0, 10) !== v) throw new BadRequest(`${k} must be a date, YYYY-MM-DD`); return v; };
  const int = (k, d, lo, hi) => { if (q[k] == null || q[k] === '') return d; const n = Number(q[k]); if (!Number.isInteger(n) || n < lo) throw new BadRequest(`${k} must be a whole number, ${lo} or more`); return Math.min(n, hi); };
  const line = q.line ? String(q.line).toUpperCase() : null, state = q.state || null;
  if (line && !LINES.includes(line)) throw new BadRequest('line must be one of ' + LINES.join(', '));
  if (state && !LABEL[state]) throw new BadRequest('state must be one of ' + Object.keys(LABEL).join(', '));
  return { from: day('from'), to: day('to'), line, state, text: q.q ? String(q.q).slice(0, 100) : null, versions: ['1', 'true', true].includes(q.versions), limit: int('limit', Math.min(1000, max), 1, max), offset: int('offset', 0, 0, 1e9) };
}
const START = `($1::date is null or X >= $1::date::timestamp ${TZ})`, END = `($2::date is null or Y < ($2::date+1)::timestamp ${TZ})`;

export async function statusHistory(db, o) {
  const { rows } = await db.query(`select line,state,title,started_at,ended_at,${local('started_at')} started_local,${local('ended_at')} ended_local,round(extract(epoch from coalesce(ended_at,now())-started_at)/60)::int minutes
    from (select line,state,title,at started_at,lead(at) over(partition by line order by id) ended_at from status_log) t
    where ${START.replace('X', "coalesce(ended_at,'infinity')")} and ${END.replace('Y', 'started_at')} and ($3::text is null or line=$3::text) and ($4::text is null or state=$4::text)
    order by started_at desc,line limit $5::int offset $6::int`, [o.from, o.to, o.line, o.state, o.limit, o.offset]);
  return rows.map(r => ({ line: r.line, state: r.state, label: LABEL[r.state], started_local: r.started_local, ended_local: r.ended_local, minutes: r.minutes, title: r.state === 'partial' || r.state === 'down' ? r.title : null, started_at: iso(r.started_at), ended_at: iso(r.ended_at) }));
}
export async function messageHistory(db, o) {
  const { rows } = await db.query(`select *,${local('published_at')} published_local,${local('back_at')} returned_local,${local('first_seen')} first_seen_local,${local('seen_at')} changed_local from (
      select *,min(seen_at) over w first_seen,max(routine_at) filter (where routine) over w back_at,row_number() over (partition by cfir_id,published_at order by id desc) rn from message_versions window w as (partition by cfir_id,published_at)) t
    where ($7::bool or rn=1) and ${START.replace('X', 'published_at')} and ${END.replace('Y', 'published_at')} and ($3::text is null or line like '%'||$3::text||'%' or line='ALL')
      and ($4::text is null or strpos(lower(concat_ws(' ',raw->'he'->>'text',raw->'he'->>'content',raw->'en'->>'text',raw->'en'->>'content')),lower($4::text))>0)
    order by published_at desc nulls last,id desc limit $5::int offset $6::int`, [o.from, o.to, o.line, o.text, o.limit, o.offset, o.versions]);
  return rows.map(r => ({
    version_id: Number(r.id), cfir_id: r.cfir_id, line: r.line, published_local: r.published_local, returned_local: r.returned_local, shown_by_cfir: r.active && r.present, back_to_routine: r.routine,
    impact: Object.entries(impact(r.raw)).map(([l, s]) => `${l}:${s}`).join(' ') || null,
    title_he: r.raw.he?.text || r.raw.he?.title || null, text_he: r.raw.he?.content || null, title_en: r.raw.en?.text || null, text_en: r.raw.en?.content || null, title_ar: r.raw.ar?.text || null, text_ar: r.raw.ar?.content || null,
    first_seen_local: r.first_seen_local, last_change_local: r.changed_local,
  }));
}
export async function coverage(db, o) {
  return (await db.query("select to_char(day,'YYYY-MM-DD') as day,ok as successful_checks,failed as failed_checks from polls_daily where ($1::date is null or day>=$1::date) and ($2::date is null or day<=$2::date) order by polls_daily.day desc limit $3::int offset $4::int", [o.from, o.to, o.limit, o.offset])).rows;
}
export const SETS = { status: statusHistory, messages: messageHistory, coverage };
export const COLUMNS = {
  status: ['line', 'state', 'label', 'started_local', 'ended_local', 'minutes', 'title', 'started_at', 'ended_at'],
  messages: ['version_id', 'cfir_id', 'line', 'published_local', 'returned_local', 'shown_by_cfir', 'back_to_routine', 'impact', 'title_he', 'text_he', 'title_en', 'text_en', 'title_ar', 'text_ar', 'first_seen_local', 'last_change_local'],
  coverage: ['day', 'successful_checks', 'failed_checks'],
};
export const csv = (cols, rows) => '\ufeff' + [cols, ...rows.map(r => cols.map(c => r[c]))].map(r => r.map(v => { const s = v == null ? '' : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(',')).join('\r\n') + '\r\n';
