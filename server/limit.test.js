import test from 'node:test'; import assert from 'node:assert/strict'; import { client, take, LIMITS } from './limit.js';
test('client address', () => {
  assert.equal(client('1.1.1.1, 8.8.8.8'), '8.8.8.8'); assert.equal(client('8.8.8.8, 10.0.0.3'), '8.8.8.8'); assert.equal(client('::ffff:8.8.4.4'), '8.8.4.4');
  assert.equal(client('2a0d:6fc0:1:2:aaaa::1'), client('2a0d:6fc0:0001:2:bbbb:0:0:9')); assert.equal(client('2001:db8::1'), '2001:db8:0:0::/64');
  for (const x of [undefined, '', 'junk', '192.168.1.1', '::1']) assert.equal(client(x), null);
});
test('limits', () => {
  const t = 6e4 * 1000; for (let i = 0; i < LIMITS.data; i++) assert.ok(take('data', 'a', 1, t).ok);
  const r = take('data', 'a', 1, t + 15000); assert.deepEqual([r.ok, r.remaining, r.reset], [false, 0, 45]);
  assert.ok(take('data', 'b', 1, t).ok); assert.ok(take('status', 'a', 1, t).ok); assert.ok(take('data', 'a', 1, t + 6e4).ok);
  let n = 0; while (take('data', 'c', 5, t + 6e4).ok) n++; assert.equal(n, 12);
  for (let i = 0; i < 5000; i++) assert.ok(take('data', null, 1, t).ok);
});
