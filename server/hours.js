// Estimated operating hours. Edit here when the timetable changes.
import { HebrewCalendar, Location } from '@hebcal/core';
export const HOURS = {
  start: 5 * 60 + 30,
  end: 15,                    // minutes after midnight, ordinary nights
  lateEnd: 120, lateDays: [4, 6], // Thursday and Saturday nights
  beforeCandles: 90,          // service winds down before Shabbat / holiday
  afterHavdalah: 60,
};
const fmt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function jlm(d) {
  const p = Object.fromEntries(fmt.formatToParts(d).map(x => [x.type, +x.value]));
  return { ymd: p.year * 10000 + p.month * 100 + p.day, min: p.hour * 60 + p.minute, dow: new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay() };
}
const loc = Location.lookup('Jerusalem');
let cache = { key: null };
function rest(now) {
  const key = jlm(now).ymd;
  if (cache.key === key) return cache.v;
  const ev = HebrewCalendar.calendar({ start: new Date(+now - 5 * 864e5), end: new Date(+now + 5 * 864e5), location: loc, candlelighting: true, il: true });
  const v = []; let from = null;
  for (const e of ev) {
    const t = e.eventTime; if (!t) continue;
    if (e.getDesc() === 'Candle lighting') from ??= +t;
    if (e.getDesc() === 'Havdalah') { v.push([(from ?? 0) - HOURS.beforeCandles * 6e4, +t + HOURS.afterHavdalah * 6e4]); from = null; }
  }
  if (from) v.push([from - HOURS.beforeCandles * 6e4, Infinity]);
  cache = { key, v };
  return v;
}
export function isRunning(now = new Date()) {
  if (rest(now).some(([a, b]) => +now >= a && +now < b)) return false;
  const { min, dow } = jlm(now);
  if (min >= HOURS.start) return true;
  return min < (HOURS.lateDays.includes((dow + 6) % 7) ? HOURS.lateEnd : HOURS.end);
}
