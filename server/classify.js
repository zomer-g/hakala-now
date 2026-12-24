// Turns Cfir's service messages into one state per line.
export const LINES = ['L1', 'L3', 'L4'];
const clean = s => (s || '').replace(/[\u200e\u200f\u202a-\u202e]/g, '').replace(/[ \t]+/g, ' ');

const REGULAR = /(יפעל|תפעל|פועל|פועלת|לפעול)[^.\n]{0,25}(כסדרו|כסדרה|כרגיל|ללא שינוי)(?![^.\n]{0,20}בין )/;
const BACK = /(תשוב|ישוב|תחזור|יחזור|חזרה|חזר) (לפעול|לשגרה|לפעילות)/;
const STOPPED = /(אינו פועל|אינה פועלת|לא (יפעל|תפעל|פועל|יופעל|תופעל)|הופסק|מופסק|מושבת|הושבת)/;
const SEGMENT = /(בין |מתחנת|עד תחנת)/;
const PARTIAL = /((פועל|פועלת|יפעל|תפעל)[^.\n]{0,60}(זמני|זמנית|חלקי|חלקית|במתכונת|בין )|עיכוב|שיבוש|תקלה|חסימ|שינויים (זמניים )?(בתנועת|בלוחות|בשירות)|תדירות)/;

// Dates written in the text ("26.12.26", "06-25.07.2026"). Returns [first, last] as YYYYMMDD numbers.
export function dateRange(text) {
  const out = [];
  const re = /(?:(\d{1,2})\s*[-–]\s*)?(?<![\d:])(\d{1,2})[./](\d{1,2})[./](\d{4}|\d{2})(?!\d)/g;
  for (const m of clean(text).matchAll(re)) {
    const y = +m[4] < 100 ? 2000 + +m[4] : +m[4], mo = +m[3];
    if (mo < 1 || mo > 12) continue;
    for (const d of [m[1], m[2]]) if (d && +d >= 1 && +d <= 31) out.push(y * 10000 + mo * 100 + +d);
  }
  return out.length ? [Math.min(...out), Math.max(...out)] : null;
}

function severity(text) {
  let sev = null;
  const partialSomewhere = /(פועל|פועלת|יפעל|תפעל)[^.\n]{0,60}בין /.test(text);
  for (const s of text.split(/[.\n]/)) {
    if (STOPPED.test(s) && !SEGMENT.test(s) && !partialSomewhere) return 'down';
    if (STOPPED.test(s) || PARTIAL.test(s)) sev = 'partial';
  }
  return sev;
}

// Which lines a message disrupts: {L3:'partial', ...}
export function impact(msg) {
  const he = msg.he || {};
  const title = clean(he.text || he.title), body = clean(he.content);
  const named = (msg.line || '').match(/L\d/g);
  const out = {};
  if (/חזרה לשגרה/.test(title) || /נסיעות (מבחן|הרצה)/.test(title)) return out;
  if (named) {
    const sev = severity(body) || severity(title);
    if (sev) for (const l of named) out[l] = sev;
    return out;
  }
  // "All lines": read it paragraph by paragraph, since it often says one line runs as usual.
  const per = {}; let last = [], general = '';
  for (const p of body.split(/\n+/)) {
    if (/^\s*(המעבר|למעבר|למידע|עמכם|עדכונים)/.test(p)) continue;
    const ls = [...new Set(p.match(/L\d/g) || [])];
    const own = ls.length ? ls : last;
    if (own.length === 0) { general += p + '\n'; continue; }
    if (ls.length) last = ls.length === 1 ? ls : [];
    for (const l of own) (per[l] ||= []).push(p);
  }
  if (Object.keys(per).length) {
    for (const l of LINES) {
      const ps = (per[l] || []);
      if (!ps.length || ps.some(p => REGULAR.test(p) && !BACK.test(p) && (p.match(/L\d/g) || []).length === 1)) continue;
      const sev = severity(ps.join('\n'));
      if (sev) out[l] = sev;
    }
    return out;
  }
  if (REGULAR.test(general)) return out;
  const sev = severity(general) || severity(title);
  if (sev) for (const l of LINES) out[l] = sev;
  return out;
}

const stamp = t => { const m = /(\d+)\/(\d+)\/(\d+) (\d+):(\d+)/.exec(t || ''); return m ? +(m[3] + m[2].padStart(2, 0) + m[1].padStart(2, 0) + m[4].padStart(2, 0) + m[5]) : 0; };

// today: YYYYMMDD in Jerusalem
export function lineStates(messages, today) {
  const res = Object.fromEntries(LINES.map(l => [l, { state: 'ok', message: null, planned: null }]));
  const open = messages.filter(m => m.active && !m.routine).sort((a, b) => stamp(b.timestamp) - stamp(a.timestamp));
  for (const m of open) {
    const range = dateRange((m.he?.text || '') + '\n' + (m.he?.content || ''));
    if (range && range[1] < today) continue; // the operator left an old notice open
    const planned = range && range[0] > today;
    for (const [l, sev] of Object.entries(impact(m))) {
      if (!res[l]) continue;
      const info = { title: clean(m.he.text || m.he.title).trim(), text: clean(m.he.content).trim(), published: m.timestamp };
      if (planned) res[l].planned ||= { ...info, date: range[0] };
      else if (res[l].state === 'ok') Object.assign(res[l], { state: sev, message: info });
    }
  }
  return res;
}
