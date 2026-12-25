// Per-client limits, counted in memory for one minute at a time. Addresses are never written anywhere.
import net from 'node:net';
export const LIMITS = { status: 600, data: 60, mcp: 300 }; // requests a minute; a CSV file counts as 5
const inner = new net.BlockList();
for (const [a, n] of [['10.0.0.0', 8], ['127.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['100.64.0.0', 10], ['169.254.0.0', 16]]) inner.addSubnet(a, n);
for (const [a, n] of [['::1', 128], ['fc00::', 7], ['fe80::', 10]]) inner.addSubnet(a, n, 'ipv6');

// The last public address in X-Forwarded-For was added by the proxy; anything before it can be forged by the caller.
export function client(xff) {
  for (const x of String(xff || '').split(',').reverse()) {
    const ip = x.trim().replace(/^::ffff:(?=\d+\.)/i, ''), v = net.isIP(ip);
    if (!v || inner.check(ip, v === 6 ? 'ipv6' : 'ipv4')) continue;
    if (v === 4) return ip;
    const [h, t] = ip.toLowerCase().split('::'), a = h ? h.split(':') : [], b = t ? t.split(':') : []; // one household is a /64
    if (ip.includes('::')) while (a.length + b.length < 8) a.push('0');
    return [...a, ...b].slice(0, 4).map(g => parseInt(g, 16).toString(16)).join(':') + '::/64';
  }
  return null;
}
let minute = 0, seen = new Map();
export function take(kind, who, cost = 1, now = Date.now()) {
  const m = Math.floor(now / 6e4), limit = LIMITS[kind], reset = 60 - Math.floor(now / 1000) % 60;
  if (m !== minute) { minute = m; seen = new Map(); }
  if (!who) return { ok: true, limit, remaining: limit, reset }; // no usable address: never lump everyone together
  const k = kind + ' ' + who, used = (seen.get(k) || 0) + cost;
  if (used > limit) return { ok: false, limit, remaining: 0, reset };
  if (seen.size < 1e5 || seen.has(k)) seen.set(k, used);
  return { ok: true, limit, remaining: limit - used, reset };
}
