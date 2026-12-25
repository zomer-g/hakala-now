import test from 'node:test'; import assert from 'node:assert/strict'; import { PGlite } from '@electric-sql/pglite';
import { SCHEMA, savePoll, saveState, statusHistory, messageHistory, coverage, parse, csv, COLUMNS, BadRequest } from './history.js'; import { handle } from './mcp.js';
const db = new PGlite(); await db.exec(SCHEMA); await db.exec(SCHEMA);
const m = (id, timestamp, o = {}) => ({ id, timestamp, line: 'L3', routine: false, routine_timestamp: '19-12-2026 18:40', active: true, he: { text: 'שינויים, "בתנועה"', content: 'קו L3 פועל זמנית בין התחנות א וב.\nתודה' }, en: { text: 'Changes', content: 'Line L3' }, ar: {}, ...o });
const all = parse({}, 5000);
test('versions, reuse of ids, removal', async () => {
  const a = m(155, '24/12/2026 17:24'), b = m(167, '24/12/2026 18:00', { line: 'ALL' });
  assert.equal(await savePoll(db, [a, b], true), 2); assert.equal(await savePoll(db, [a, b], true), 0);
  const back = { ...a, routine: true, routine_timestamp: '24-12-2026 17:49' };
  assert.equal(await savePoll(db, [back, b], true), 1);
  assert.equal(await savePoll(db, [{ ...back, routine: false, active: false }, b], true), 1); // hidden later, the return time must survive
  assert.equal(await savePoll(db, [m(155, '26/12/2026 09:00'), b], true), 1); // same id, new event
  assert.equal(await savePoll(db, [m(155, '26/12/2026 09:00')], true), 1); // 167 removed
  assert.equal(await savePoll(db, null, false), 0);
  const r = await messageHistory(db, all); assert.equal(r.length, 3);
  const old = r.find(x => x.published_local === '2026-12-24 17:24'); assert.equal(old.returned_local, '2026-12-24 17:49'); assert.equal(old.shown_by_cfir, false); assert.equal(old.impact, 'L3:partial');
  assert.equal(r.find(x => x.cfir_id === 167).shown_by_cfir, false);
  assert.equal((await messageHistory(db, parse({ versions: '1' }, 5000))).length, 6);
  assert.equal((await messageHistory(db, parse({ from: '2026-12-26', to: '2026-12-26' }, 5000))).length, 1);
  assert.equal((await messageHistory(db, parse({ line: 'L1' }, 5000))).length, 1); // the "all lines" notice
  assert.equal((await messageHistory(db, parse({ q: 'פועל זמנית' }, 5000))).length, 3); assert.equal((await messageHistory(db, parse({ q: "%'" }, 5000))).length, 0);
  assert.deepEqual((await coverage(db, all)).map(x => [x.successful_checks, x.failed_checks]), [[6, 1]]);
  assert.match(csv(COLUMNS.messages, r), /"שינויים, ""בתנועה"""/);
});
test('state intervals', async () => {
  await db.exec("insert into status_log(at,line,state,title) values('2026-12-24 20:00+02','L1','ok',null),('2026-12-24 21:55+02','L1','partial','הפגנה'),('2026-12-25 02:00+02','L1','closed','הפגנה')");
  await saveState(db, 'L1', 'closed', null); await saveState(db, 'L3', 'ok', null);
  const r = await statusHistory(db, parse({ line: 'l1' }, 5000)); assert.equal(r.length, 3);
  assert.deepEqual([r[1].minutes, r[1].started_local, r[1].title, r[0].ended_at, r[0].title], [245, '2026-12-24 21:55', 'הפגנה', null, null]);
  assert.equal((await statusHistory(db, parse({ line: 'L1', to: '2026-12-24' }, 5000))).length, 2);
  assert.equal((await statusHistory(db, parse({ state: 'partial', from: '2026-12-25', to: '2026-12-25' }, 5000))).length, 1);
});
test('bad input', () => { for (const q of [{ from: '1/1/26' }, { from: '2026-02-31' }, { line: 'L2' }, { state: 'x' }, { limit: '-1' }, { offset: 'a' }]) assert.throws(() => parse(q, 10), BadRequest); assert.equal(parse({ limit: '99' }, 10).limit, 10); });
test('mcp', async () => {
  const ctx = { db, status: () => ({ lines: [] }) }, call = (method, params, id = 1) => handle({ jsonrpc: '2.0', id, method, params }, ctx);
  assert.equal((await call('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion, '2025-06-18');
  assert.equal((await call('initialize', { protocolVersion: '1999' })).result.protocolVersion, '2025-11-25');
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, ctx), null);
  assert.equal((await call('tools/list')).result.tools.length, 4);
  assert.equal((await call('tools/call', { name: 'search_messages', arguments: { q: 'זמנית', limit: 2 } })).result.structuredContent.more, true);
  assert.equal((await call('tools/call', { name: 'status_history', arguments: { state: 'partial' } })).result.structuredContent.rows.length, 1);
  for (const n of ['get_status', 'data_coverage']) assert.ok(!(await call('tools/call', { name: n })).result.isError);
  assert.equal((await call('tools/call', { name: 'status_history', arguments: { line: 'x' } })).result.isError, true);
  assert.equal((await call('nope')).error.code, -32601); assert.equal((await handle([], ctx)).error.code, -32600);
});
