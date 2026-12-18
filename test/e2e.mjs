// End-to-end check against a running test server (admin password: localadmin). Usage: node test/e2e.mjs <base-url> <agent-dir>
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const [BASE, AGENT] = process.argv.slice(2);
const PUB = (await (await fetch(BASE + '/signup')).text()).match(/data-encrypt="([^"]+)"/)[1];
const key = await crypto.subtle.importKey('spki', Buffer.from(PUB, 'base64'), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
const blob = async e => Buffer.from(await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, key, new TextEncoder().encode(e))).toString('base64');
function client() {
  const jar = {};
  const call = async (method, path, body) => {
    const headers = { Cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), Origin: BASE };
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body) { payload = new URLSearchParams(); for (const [k, v] of Object.entries(body)) for (const x of [].concat(v)) payload.append(k, x); }
    const r = await fetch(BASE + path, { method, headers, body: payload, redirect: 'manual' });
    for (const sc of r.headers.getSetCookie()) { const [kv] = sc.split(';'); const i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
    const loc = r.headers.get('location');
    return { status: r.status, loc: loc ? decodeURIComponent(loc) : '', text: await r.text() };
  };
  return { get: p => call('GET', p), post: (p, b) => call('POST', p, b || {}) };
}
const agent = () => execFileSync('python3', [AGENT + '/agent.py', '--once'], { env: { ...process.env, AGENT_HOME: AGENT }, encoding: 'utf8' });
const outbox = () => { try { return readdirSync(AGENT + '/outbox').sort().map(f => readFileSync(`${AGENT}/outbox/${f}`, 'utf8').replace(/=\r?\n/g, '').replace(/=3D/g, '=')); } catch { return []; } };
const clearOutbox = () => rmSync(AGENT + '/outbox', { recursive: true, force: true });
const step = s => console.log('✓', s);
clearOutbox();

// admin: questionnaire + experiment
const A = client();
assert.equal((await A.get('/admin')).status, 302);
assert.match((await A.post('/admin/login', { password: 'wrong' })).text, /non corretta/);
assert.equal((await A.post('/admin/login', { password: 'localadmin' })).loc, '/admin');
let r = await A.post('/admin/questionnaires', { source: readFileSync('questionnaires/isi.md', 'utf8') });
const qid = +r.loc.match(/questionnaires\/(\d+)/)[1];
assert.match((await A.post('/admin/questionnaires', { source: 'garbage' })).loc, /err=/);
await A.post(`/admin/questionnaires/${qid}/active`);
const fd = new FormData();
for (const [k, v] of Object.entries({ title: 'Studio di prova', description: 'Descrizione', mode: 'in_person', duration_min: '30', max_participants: '1', location: 'Aula 1', audience: 'invited' })) fd.append(k, v);
fd.append('image', new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }), 'x.png');
r = await A.post('/admin/experiments', fd);
const eid = +r.loc.match(/experiments\/(\d+)/)[1];
await A.post(`/admin/experiments/${eid}/criteria`, { req: String(qid), c_score: `${qid}|totale`, c_op: '>=', c_value: '10' });
const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
assert.match((await A.post(`/admin/experiments/${eid}/slots`, { date: day, from: '09:00', to: '10:30', gap: '0' })).loc, /3 turni/);
await A.post(`/admin/experiments/${eid}/status`, { status: 'open' });
step('admin creates questionnaire, experiment, criteria, slots');

// sign-up
const ft = async c => (await c.get('/signup')).text.match(/name="ft" value="([^"]+)"/)[1];
const signup = async (code, email, inPerson = '1') => { const c = client(); const r = await c.post('/signup', { ft: await ft(c), code, password: 'password-lunga', password2: 'password-lunga', email_blob: await blob(email), in_person: inPerson, adult: '1', consent: '1' }); return { c, r }; };
const { c: P1, r: s1 } = await signup('MB011950', 'uno@example.org');
assert.match(s1.loc, /^\/home/);
const { c: P2 } = await signup('GR151960', 'due@example.org');
assert.match((await signup('mb 01 1950', 'tre@example.org')).r.text, /già in uso/);
{ const c = client(); assert.match((await c.post('/signup', { ft: await ft(c), website: 'x', code: 'BOT00001', password: 'password-lunga', password2: 'password-lunga', email_blob: await blob('bot@example.org'), adult: '1', consent: '1' })).text, /Non è stato possibile completare/);
  assert.match((await c.post('/signup', { ft: '1.abc', code: 'BOT00001', password: 'password-lunga', password2: 'password-lunga', email_blob: await blob('bot@example.org'), adult: '1', consent: '1' })).text, /Non è stato possibile completare/); }
assert.match((await client().post('/signup', { ft: await ft(client()), code: 'ZZ999999', password: 'password-lunga', password2: 'password-lunga', email_blob: 'uno@example.org', adult: '1', consent: '1' })).text, /cifrare/);
assert.equal((await fetch(BASE + '/signup', { method: 'POST', body: new URLSearchParams({ code: 'x' }) })).status, 403);
agent();
let mails = outbox();
assert.equal(mails.length, 2);
for (const m of mails) assert.match((await client().get(m.match(/\/verify\?t=[0-9a-f]+/)[0])).text, /Email confermata/);
clearOutbox();
step('sign-up, email decrypted only by the agent, verification');

// questionnaires and eligibility
const answers = v => Object.fromEntries(['1a', '1b', '1c', 2, 3, 4, 5].map(i => ['q_' + i, String(v)]));
assert.match((await P1.post(`/questionnaires/${qid}`, { q_1a: '9' })).text, /Controlla le domande/);
assert.match((await P1.post(`/questionnaires/${qid}`, answers(3))).loc, /ok=/);
await P2.post(`/questionnaires/${qid}`, answers(0));
assert.doesNotMatch((await P1.get('/experiments')).text, /Studio di prova/);
assert.match((await A.get(`/admin/experiments/${eid}?tab=criteri`)).text, /<b>1<\/b><span>rispettano/);
assert.match((await A.post(`/admin/experiments/${eid}/invite`, {})).loc, /1 inviti/);
agent(); mails = outbox();
assert.equal(mails.length, 1); assert.match(mails[0], /To: uno@example.org/); assert.doesNotMatch(mails[0], /Studio di prova/); clearOutbox();
assert.match((await P1.get('/experiments')).text, /Studio di prova/);
assert.equal((await P2.get(`/experiments/${eid}`)).status, 404);
step('scores, filter, invitation reaches only the matching participant');

// booking, capacity, export
r = await P1.get(`/experiments/${eid}`);
const slot = r.text.match(/name="slot" value="(\d+)"/)[1];
assert.match((await P1.post(`/experiments/${eid}/book`, { slot })).loc, /ok=/);
r = await P1.get(`/experiments/${eid}`);
const code = r.text.match(/class="idcode">([0-9A-F-]+)</)[1];
r = await A.get(`/admin/experiments/${eid}?tab=partecipanti`);
assert.match(r.text, /posti esauriti/); assert.ok(r.text.includes(code));
const csv = (await A.get(`/admin/experiments/${eid}/export.csv`)).text;
assert.ok(csv.includes(code) && csv.includes('isi_totale') && csv.split('\r\n')[1].includes(',21,'));
assert.doesNotMatch(csv + r.text, /MB011950|uno@example/);
const bid = (await P1.get(`/experiments/${eid}`)).text.match(/bookings\/(\d+)\/cancel/)[1];
await P1.post(`/bookings/${bid}/cancel`);
assert.match((await A.get(`/admin/experiments/${eid}`)).text, /tag open">Aperto/);
agent(); clearOutbox();
step('booking, auto-close at maximum, per-experiment code, CSV, cancel reopens');

// recovery by email, duplicates, deletion
await client().post('/forgot', { email_blob: await blob('uno@example.org') });
await client().post('/forgot', { email_blob: await blob('nessuno@example.org') });
agent(); mails = outbox(); assert.equal(mails.length, 1); clearOutbox();
const t = mails[0].match(/\/reset\?t=([0-9a-f]+)/)[1];
assert.match((await client().post('/reset', { t, password: 'nuova-password-1', code: 'NUOVO123' })).loc, /login/);
assert.equal((await client().post('/login', { code: 'MB011950', password: 'nuova-password-1' })).status, 200);
const P1b = client();
assert.equal((await P1b.post('/login', { code: 'nuovo123', password: 'nuova-password-1' })).loc, '/home');
assert.equal((await P1.get('/home')).status, 302);
const { c: P3 } = await signup('DUPL0001', 'UNO@example.org');
agent(); mails = outbox(); assert.equal(mails.length, 1); assert.match(mails[0], /esiste gi/); clearOutbox();
assert.equal((await P3.get('/home')).status, 302);
assert.match((await P1b.post('/profile/delete', { current: 'nuova-password-1' })).loc, /Account eliminato/);
agent();
assert.match((await A.get('/admin')).text, /<span>Iscritti<\/span><b>1<\/b>/);
assert.equal(execFileSync('python3', ['-c', `import sqlite3;print(sqlite3.connect('${AGENT}/emails.db').execute('select group_concat(email) from emails').fetchone()[0])`], { encoding: 'utf8' }).trim(), 'due@example.org');
step('recovery by encrypted email, duplicate email blocked, account deletion removes the address');
// floods: per-address cap, then the address list can be rebuilt from the private key alone
let blocked = 0;
for (let i = 0; i < 9; i++) if (/Troppe iscrizioni/.test((await signup('FLOOD00' + i, `f${i}@example.org`)).r.text)) blocked++;
assert.ok(blocked >= 3, 'per-address cap');
agent(); clearOutbox();
rmSync(AGENT + '/emails.db', { force: true }); rmSync(AGENT + '/emails.db-wal', { force: true }); rmSync(AGENT + '/emails.db-shm', { force: true });
assert.match(execFileSync('python3', [AGENT + '/agent.py', '--rebuild'], { env: { ...process.env, AGENT_HOME: AGENT }, encoding: 'utf8' }), /rebuild done/);
assert.ok(+execFileSync('python3', ['-c', `import sqlite3;print(sqlite3.connect('${AGENT}/emails.db').execute('select count(*) from emails').fetchone()[0])`], { encoding: 'utf8' }) >= 2);
step('sign-up flood is capped; address list rebuilt from encrypted copies');
console.log('ALL OK');
