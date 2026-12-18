import type { Context } from 'hono';
import { getCookie } from 'hono/cookie';
import type { Db } from './db';

export type Env = { DB: Db; PEPPER: string; AGENT_TOKEN: string; ADMIN_PASSWORD: string; EMAIL_PUBLIC_KEY: string; PUBLIC_URL?: string;
  IP?: string; SIGNUP_MAX_PER_HOUR?: string; SIGNUP_MIN_SECONDS?: string; HOME_UNIVERSITY?: string };
export type Ctx = Context<{ Bindings: Env; Variables: { pid?: number; admin?: boolean; participant?: any } }>;

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const unhex = (s: string) => new Uint8Array(s.match(/../g)!.map(h => parseInt(h, 16)));

export const now = () => Math.floor(Date.now() / 1000);
/** Current wall time in Europe/Rome as YYYY-MM-DDTHH:MM (same format as slots). */
export const nowRome = () => new Date().toLocaleString('sv-SE', { timeZone: 'Europe/Rome' }).replace(' ', 'T').slice(0, 16);
const wd = (s: string, long = false) => new Date(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))).toLocaleDateString('it-IT', { weekday: long ? 'long' : 'short', timeZone: 'UTC' });
/** "mar 22/12/2026, ore 09:00" */
export const fmtSlot = (s: string) => `${wd(s)} ${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}, ore ${s.slice(11, 16)}`;
/** "martedì 22/12/2026" */
export const fmtDay = (s: string) => `${wd(s, true)} ${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
export const fmtDate = (ts: number) => new Date(ts * 1000).toLocaleDateString('it-IT', { timeZone: 'Europe/Rome' });

export async function sha256(s: string) { return hex(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
export async function hmac(key: string, msg: string) {
  const k = await crypto.subtle.importKey('raw', enc.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
}
export function randomToken(bytes = 32) { return hex(crypto.getRandomValues(new Uint8Array(bytes)).buffer); }
export async function safeEqual(a: string, b: string) {
  const [x, y] = await Promise.all([sha256('cmp:' + a), sha256('cmp:' + b)]);
  let d = 0; for (let i = 0; i < x.length; i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}

const ITER = 100000;
async function pbkdf2(pw: string, salt: Uint8Array, iter: number) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as any, iterations: iter }, k, 256));
}
export async function hashPassword(pw: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `pbkdf2$${ITER}$${hex(salt.buffer)}$${await pbkdf2(pw, salt, ITER)}`;
}
export async function verifyPassword(pw: string, stored: string) {
  const [, iter, salt, h] = stored.split('$');
  return safeEqual(await pbkdf2(pw, unhex(salt), +iter), h);
}

export const normalizeCode = (s: string) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const validCode = (s: string) => /^[A-Z0-9]{6,16}$/.test(s);
export const codeHash = (env: Env, code: string) => hmac(env.PEPPER, 'code:' + code);
/** ID shown to researchers and in exports: different in every experiment, cannot be joined across experiments. */
export async function expId(env: Env, experimentId: number, pid: number) {
  const h = await hmac(env.PEPPER, `exp:${experimentId}:${pid}`);
  return (h.slice(0, 4) + '-' + h.slice(4, 8)).toUpperCase();
}
/** The encrypted email is RSA-3072 OAEP output: 384 bytes, base64. */
export const validBlob = (b: string) => typeof b === 'string' && /^[A-Za-z0-9+/]{512}$/.test(b);

export const db = (c: Ctx, sql: string, ...args: any[]) => c.env.DB.prepare(sql).bind(...args);
export const one = <T = any>(c: Ctx, sql: string, ...a: any[]) => db(c, sql, ...a).first<T>();
export const all = async <T = any>(c: Ctx, sql: string, ...a: any[]) => (await db(c, sql, ...a).all<T>()).results;
export const run = (c: Ctx, sql: string, ...a: any[]) => db(c, sql, ...a).run();

/** Max 10 attempts per 15 minutes per key. Returns false when blocked. */
export async function rateLimit(c: Ctx, key: string, max = 10, windowS = 900) {
  const t = now();
  const r = await one(c, 'SELECT count, window_start FROM login_attempts WHERE key=?', key);
  if (!r || t - r.window_start > windowS) { await run(c, 'INSERT OR REPLACE INTO login_attempts(key,count,window_start) VALUES(?,1,?)', key, t); return true; }
  if (r.count >= max) return false;
  await run(c, 'UPDATE login_attempts SET count=count+1 WHERE key=?', key);
  return true;
}

// ---------- protection against automated sign-ups ----------
// Visitor addresses are only kept in memory, mixed with a random value that changes at every restart; nothing is written to disk.
const ipSalt = randomToken(16), ipHits = new Map<string, number[]>();
export async function ipLimit(c: Ctx, bucket: string, max: number, windowS: number) {
  const key = await sha256(`${ipSalt}:${bucket}:${c.env.IP || ''}`), t = now();
  const recent = (ipHits.get(key) || []).filter(x => t - x < windowS);
  if (recent.length >= max) { ipHits.set(key, recent); return false; }
  recent.push(t); ipHits.set(key, recent);
  if (ipHits.size > 50000) for (const [k, v] of ipHits) if (!v.some(x => t - x < 86400)) ipHits.delete(k);
  return true;
}
/** Signed timestamp put in a form: lets us refuse forms sent faster than a person could fill them, or replayed hours later. */
export async function formToken(env: Env) { const t = now(); return `${t}.${await hmac(env.PEPPER, 'form:' + t)}`; }
export async function formTokenOk(env: Env, tok: string) {
  const [t, sig] = String(tok || '').split('.'), age = now() - +t;
  return !!sig && (await safeEqual(sig, await hmac(env.PEPPER, 'form:' + t))) && age >= +(env.SIGNUP_MIN_SECONDS ?? 3) && age < 7200;
}

export async function createSession(c: Ctx, kind: 'participant' | 'admin', pid: number | null) {
  const tok = randomToken();
  const ttl = kind === 'admin' ? 12 * 3600 : 7 * 86400;
  await run(c, 'INSERT INTO sessions(token_hash,kind,participant_id,expires_at) VALUES(?,?,?,?)', await sha256(tok), kind, pid, now() + ttl);
  c.header('Set-Cookie', `${kind === 'admin' ? 'asid' : 'sid'}=${tok}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${ttl}`, { append: true });
}
export async function loadSession(c: Ctx, kind: 'participant' | 'admin') {
  const tok = getCookie(c, kind === 'admin' ? 'asid' : 'sid');
  if (!tok) return null;
  return one(c, 'SELECT * FROM sessions WHERE token_hash=? AND kind=? AND expires_at>?', await sha256(tok), kind, now());
}
export async function destroySession(c: Ctx, kind: 'participant' | 'admin') {
  const name = kind === 'admin' ? 'asid' : 'sid', tok = getCookie(c, name);
  if (tok) await run(c, 'DELETE FROM sessions WHERE token_hash=?', await sha256(tok));
  c.header('Set-Cookie', `${name}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`, { append: true });
}

/** Queue work for the mail agent on the University machine. It stays queued until the agent confirms it. */
export async function enqueue(c: Ctx, kind: string, pid: number | null, payload: Record<string, any>) {
  await run(c, 'INSERT INTO mail_jobs(kind,participant_id,payload,created_at) VALUES(?,?,?,?)', kind, pid, JSON.stringify(payload), now());
}
export const mail = (c: Ctx, pid: number, subject: string, body: string) => enqueue(c, 'mail', pid, { subject, body: body + SIGN });
export const SIGN = '\n\n--\nSperimentiAmo – Università di Pisa\nRicevi questo messaggio perché sei iscritto/a a SperimentiAmo.';
/** Address used in email links. PUBLIC_URL overrides it when the app sits behind a proxy. */
export const origin = (c: Ctx) => c.env.PUBLIC_URL || new URL(c.req.url).origin;

export async function createToken(c: Ctx, kind: 'verify' | 'reset', pid: number) {
  const tok = randomToken();
  // Long expiry at creation: the agent may be offline. Reset tokens are shortened to 2h once the email is actually sent.
  await run(c, 'INSERT INTO tokens(token_hash,kind,participant_id,expires_at) VALUES(?,?,?,?)', await sha256(tok), kind, pid, now() + 30 * 86400);
  return { tok, hash: await sha256(tok) };
}
export async function verifyMail(c: Ctx, pid: number) {
  const { tok } = await createToken(c, 'verify', pid);
  return { subject: 'SperimentiAmo – conferma il tuo indirizzo email',
    body: `Ciao,\n\nper confermare il tuo indirizzo email apri questo link:\n${origin(c)}/verify?t=${tok}\n\nSe non ti sei iscritto/a tu, ignora questo messaggio.` + SIGN };
}
export async function resetMail(c: Ctx, pid: number) {
  const { tok, hash } = await createToken(c, 'reset', pid);
  return { subject: 'SperimentiAmo – recupero accesso', token_hash: hash,
    body: `Ciao,\n\nper impostare una nuova password (e, se serve, un nuovo codice) apri questo link entro 2 ore:\n${origin(c)}/reset?t=${tok}\n\nSe non hai chiesto tu il recupero, ignora questo messaggio.` + SIGN };
}

// ---------- eligibility ----------
export type Cond = { qid: number; score: string; op: string; value: number };
export type Filter = { conds: Cond[] };
export const OPS: Record<string, (a: number, b: number) => boolean> = {
  '>=': (a, b) => a >= b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '<': (a, b) => a < b, '=': (a, b) => a === b,
};
export function evalFilter(f: Filter, inPersonNeeded: boolean, p: { in_person: number }, latest: Map<number, any>, required: number[]) {
  const missing = new Set<number>();
  for (const q of required) if (!latest.has(q)) missing.add(q);
  let pass = !inPersonNeeded || !!p.in_person;
  for (const cd of f.conds) {
    const r = latest.get(cd.qid);
    if (!r) { missing.add(cd.qid); continue; }
    const v = r.scores[cd.score];
    if (v === null || v === undefined || !OPS[cd.op] || !OPS[cd.op](v, cd.value)) pass = false;
  }
  return { missing: [...missing], eligible: pass && missing.size === 0, pass };
}
/** Latest response per questionnaire for one participant. */
export async function latestResponses(c: Ctx, pid: number) {
  const rows = await all(c, `SELECT r.* FROM responses r JOIN (SELECT questionnaire_id q, MAX(id) m FROM responses WHERE participant_id=? GROUP BY questionnaire_id) x ON r.id=x.m`, pid);
  return new Map<number, any>(rows.map(r => [r.questionnaire_id, { ...r, scores: JSON.parse(r.scores), answers: JSON.parse(r.answers) }]));
}
export async function expMeta(c: Ctx, e: any) {
  const required = (await all(c, 'SELECT questionnaire_id q FROM experiment_questionnaires WHERE experiment_id=?', e.id)).map(r => r.q as number);
  return { required, filter: JSON.parse(e.filter || '{"conds":[]}') as Filter, inPerson: e.mode === 'in_person' };
}
export const activeBookings = async (c: Ctx, eid: number) => (await one(c, "SELECT COUNT(*) n FROM bookings WHERE experiment_id=? AND status!='cancelled'", eid))!.n as number;
/** Close automatically when full, reopen when a place frees up (only if it was closed automatically). */
export async function syncCapacity(c: Ctx, eid: number) {
  const e = await one(c, 'SELECT * FROM experiments WHERE id=?', eid);
  if (!e || e.max_participants === null) return;
  const n = await activeBookings(c, eid);
  if (e.status === 'open' && n >= e.max_participants) await run(c, "UPDATE experiments SET status='closed', closed_reason='auto' WHERE id=?", eid);
  else if (e.status === 'closed' && e.closed_reason === 'auto' && n < e.max_participants) await run(c, "UPDATE experiments SET status='open', closed_reason=NULL WHERE id=?", eid);
}
export const csvCell = (v: any) => { const s = v === null || v === undefined ? '' : Array.isArray(v) ? v.join('|') : String(v); return /[",\n;]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

// ---------- network of universities (Circle U.) ----------
// In this version the network is simulated inside one site: every participant and experiment belongs to a university.
export const UNIVERSITIES = [
  { id: 'pisa', name: 'Università di Pisa', city: 'Pisa', lat: 43.716, lon: 10.399 },
  { id: 'aarhus', name: 'Aarhus University', city: 'Aarhus', lat: 56.168, lon: 10.203 },
  { id: 'berlin', name: 'Humboldt-Universität zu Berlin', city: 'Berlino', lat: 52.518, lon: 13.393 },
  { id: 'london', name: "King's College London", city: 'Londra', lat: 51.511, lon: -0.116 },
  { id: 'paris', name: 'Université Paris Cité', city: 'Parigi', lat: 48.851, lon: 2.34 },
  { id: 'belgrade', name: 'University of Belgrade', city: 'Belgrado', lat: 44.818, lon: 20.457 },
  { id: 'louvain', name: 'UCLouvain', city: 'Louvain-la-Neuve', lat: 50.668, lon: 4.612 },
  { id: 'oslo', name: 'University of Oslo', city: 'Oslo', lat: 59.94, lon: 10.722 },
  { id: 'vienna', name: 'University of Vienna', city: 'Vienna', lat: 48.213, lon: 16.36 },
];
export const uniName = (id: string) => UNIVERSITIES.find(u => u.id === id)?.name || id;
export const validUni = (id: any) => (UNIVERSITIES.some(u => u.id === id) ? (id as string) : 'pisa');
export const homeUni = (env: Env) => validUni(env.HOME_UNIVERSITY);

/** Link that opens the place in Google Maps: the one typed by the experimenter, or a search for the written address. */
export const mapsUrl = (e: { map_url?: string; location?: string }) => e.map_url || (e.location ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(e.location) : '');

// ---------- calendar ----------
/** Europe/Rome wall time "YYYY-MM-DDTHH:MM" → the same instant in UTC, as "YYYYMMDDTHHMMSSZ". */
export function romeToUtc(s: string) {
  const guess = Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10), +s.slice(11, 13), +s.slice(14, 16));
  const shown = new Date(guess).toLocaleString('sv-SE', { timeZone: 'Europe/Rome' });
  const off = Date.UTC(+shown.slice(0, 4), +shown.slice(5, 7) - 1, +shown.slice(8, 10), +shown.slice(11, 13), +shown.slice(14, 16)) - guess;
  return new Date(guess - off).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
}
const icsText = (t: string) => String(t || '').replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n');
export type CalEvent = { uid: string; start: string; end: string; title: string; location?: string; description?: string };
export function icsFile(name: string, events: CalEvent[]) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SperimentiAmo//IT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + icsText(name), 'X-WR-TIMEZONE:Europe/Rome'];
  for (const e of events) lines.push('BEGIN:VEVENT', 'UID:' + e.uid + '@sperimentiamo', 'DTSTAMP:' + stamp, 'DTSTART:' + romeToUtc(e.start), 'DTEND:' + romeToUtc(e.end), 'SUMMARY:' + icsText(e.title),
    ...(e.location ? ['LOCATION:' + icsText(e.location)] : []), ...(e.description ? ['DESCRIPTION:' + icsText(e.description)] : []), 'END:VEVENT');
  lines.push('END:VCALENDAR');
  return new Response(lines.join('\r\n') + '\r\n', { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="sperimentiamo.ics"' } });
}
/** Secret part of a calendar address: whoever has the address can read that calendar, nobody else. */
export const calToken = async (env: Env, what: string) => (await hmac(env.PEPPER, 'cal:' + what)).slice(0, 32);
export const googleCalUrl = (e: CalEvent) => 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent(e.title) + '&dates=' + romeToUtc(e.start) + '/' + romeToUtc(e.end) +
  (e.location ? '&location=' + encodeURIComponent(e.location) : '') + (e.description ? '&details=' + encodeURIComponent(e.description) : '');
