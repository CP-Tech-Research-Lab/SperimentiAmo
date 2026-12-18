// Fills the database with fictitious participants, answers, experiments and bookings, to show how the site works.
// Everything it creates is marked demo=1 and is removed and recreated at each run. Real records are never touched.
//   npm run demo            create / refresh the demo data
//   npm run demo -- --clear remove it
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db';
import { hashPassword, codeHash, UNIVERSITIES, OPS } from '../src/lib';
import { parseQuestionnaire, computeScores, itemsOf, Definition } from '../src/qparse';

const DATA = process.env.SPERIMENTIAMO_DATA || join(homedir(), 'sperimentiamo-data');
const cfg: Record<string, string> = {};
for (const l of readFileSync(join(DATA, 'secrets.env'), 'utf8').split('\n')) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/); if (m) cfg[m[1]] = m[2].trim(); }
const env: any = { PEPPER: cfg.PEPPER };
const root = join(import.meta.dirname, '..');
const db = openDb(join(DATA, 'sperimentiamo.db'), join(root, 'schema.sql'));
const q = (sql: string, ...a: any[]) => db.prepare(sql).bind(...a);
const now = Math.floor(Date.now() / 1000);

// reproducible pseudo-random numbers
let seed = 20261218;
const rnd = () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
const shuffle = <T>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const hhmm = (m: number) => `${String(Math.floor((((m % 1440) + 1440) % 1440) / 60)).padStart(2, '0')}:${String((((m % 1440) + 1440) % 1440) % 60).padStart(2, '0')}`;
const romeDay = (offset: number) => new Date(Date.now() + offset * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' });
const weekday = (d: string) => new Date(d + 'T12:00:00Z').getUTCDay();

// ---------- remove previous demo data
const demoP = '(SELECT id FROM participants WHERE demo=1)', demoE = '(SELECT id FROM experiments WHERE demo=1)';
await db.batch([...['responses', 'bookings', 'invitations', 'sessions', 'tokens', 'mail_jobs'].map(t => q(`DELETE FROM ${t} WHERE participant_id IN ${demoP}`)),
  ...['bookings', 'slots', 'invitations', 'experiment_questionnaires'].map(t => q(`DELETE FROM ${t} WHERE experiment_id IN ${demoE}`)),
  q('DELETE FROM participants WHERE demo=1'), q('DELETE FROM experiments WHERE demo=1')]);
if (process.argv.includes('--clear')) { console.log('Demo data removed.'); process.exit(0); }

// ---------- questionnaires: load or update from the files, and activate
const Q: Record<string, { id: number; version: number; def: Definition }> = {};
for (const slug of ['isi', 'psqi', 'lsas', 'psqi-a']) {
  const src = readFileSync(join(root, 'questionnaires', slug + '.md'), 'utf8'), def = parseQuestionnaire(src);
  let row = await q('SELECT q.id, q.version, v.source FROM questionnaires q JOIN questionnaire_versions v ON v.questionnaire_id=q.id AND v.version=q.version WHERE q.slug=?', slug).first();
  if (!row) { const r = await q('INSERT INTO questionnaires(slug,title,created_at) VALUES(?,?,?)', slug, def.title, now).run(); row = { id: r.meta.last_row_id, version: 0, source: '' }; }
  if (row.source !== src) { await q('INSERT INTO questionnaire_versions(questionnaire_id,version,definition,source,created_at) VALUES(?,?,?,?,?)', row.id, row.version + 1, JSON.stringify(def), src, now).run(); row.version++; }
  await q('UPDATE questionnaires SET version=?, title=?, active=1 WHERE id=?', row.version, def.title, row.id).run();
  Q[slug] = { id: row.id, version: row.version, def };
}

// ---------- participants
const COUNTS: Record<string, number> = { pisa: 96, paris: 31, berlin: 28, oslo: 24, london: 22, vienna: 19, aarhus: 15, louvain: 14, belgrade: 12 };
const unusable = await hashPassword('x' + rnd() + rnd());   // demo participants cannot log in, except the one below
type P = { id: number; university: string; in_person: number; verified: number; trait: number; created: number; scores: Record<string, any> };
const people: P[] = [], stmts: any[] = [];
const fakeBlob = () => Buffer.from(Array.from({ length: 384 }, () => Math.floor(rnd() * 256))).toString('base64');
let n = 0;
for (const u of UNIVERSITIES) for (let i = 0; i < (COUNTS[u.id] || 0); i++) {
  const p: P = { id: 100000000000 + Math.floor(rnd() * 9e11), university: u.id, in_person: rnd() < 0.58 ? 1 : 0, verified: rnd() < 0.86 ? 1 : 0, trait: Math.pow(rnd(), 1.7), created: now - Math.floor(rnd() * 90 * 86400), scores: {} };
  people.push(p);
  stmts.push(q('INSERT INTO participants(id,code_hash,pw_hash,email_blob,in_person,email_verified,university,demo,created_at) VALUES(?,?,?,?,?,?,?,1,?)', p.id, await codeHash(env, 'DEMO' + String(++n).padStart(6, '0')), unusable, fakeBlob(), p.in_person, p.verified, p.university, p.created));
}
// one account you can log in with
const demo: P = { id: 100000000000 + Math.floor(rnd() * 9e11), university: 'pisa', in_person: 1, verified: 1, trait: 0.18, created: now - 20 * 86400, scores: {} };
people.push(demo);
stmts.push(q('INSERT INTO participants(id,code_hash,pw_hash,email_blob,in_person,email_verified,university,demo,created_at) VALUES(?,?,?,?,1,1,?,1,?)', demo.id, await codeHash(env, 'DEMO2026'), await hashPassword('sperimentiamo-demo'), fakeBlob(), 'pisa', demo.created));

// ---------- answers: each person has an overall tendency, plus noise per question
function answer(def: Definition, slug: string, p: P) {
  const a: Record<string, any> = {};
  for (const it of itemsOf(def)) {
    if (slug === 'psqi' && ['1', '2', '3', '4'].includes(it.id)) continue;
    const opts = it.kind === 'scale' ? def.scales[it.scale!] : it.options;
    if (it.kind === 'scale' || it.kind === 'choice') { if (it.optional && rnd() < 0.5) continue; a[it.id] = opts![clamp(Math.round(p.trait * (opts!.length - 1) + (rnd() - 0.5) * 1.6), 0, opts!.length - 1)].v; }
    else if (it.kind === 'number') a[it.id] = Math.round((it.min ?? 0) + rnd() * ((it.max ?? 10) - (it.min ?? 0)));
    else if (it.kind === 'time') a[it.id] = hhmm(Math.floor(rnd() * 1440));
  }
  if (slug === 'psqi') { // coherent sleep times: worse sleepers go to bed later, take longer, sleep less
    const bed = 22 * 60 + 30 + Math.round((p.trait * 150 + rnd() * 60) / 15) * 15, up = 6 * 60 + 30 + Math.round((rnd() * 150) / 15) * 15, inBed = (up + 1440 - bed) % 1440;
    a['1'] = hhmm(bed); a['3'] = hhmm(up); a['2'] = Math.round((5 + p.trait * 60 + rnd() * 15) / 5) * 5;
    a['4'] = Math.round(clamp((inBed / 60) * (0.97 - p.trait * 0.35 - rnd() * 0.08), 3, 10) * 2) / 2;
  }
  return a;
}
const FILL: Record<string, number> = { isi: 0.8, psqi: 0.66, lsas: 0.55, 'psqi-a': 0.34 };
for (const p of people) for (const slug of Object.keys(Q)) {
  if (p === demo ? !['isi', 'psqi'].includes(slug) : rnd() > FILL[slug]) continue;
  const a = answer(Q[slug].def, slug, p), sc = computeScores(Q[slug].def, a);
  p.scores[slug] = sc;
  stmts.push(q('INSERT INTO responses(participant_id,questionnaire_id,version,answers,scores,created_at) VALUES(?,?,?,?,?,?)', p.id, Q[slug].id, Q[slug].version, JSON.stringify(a), JSON.stringify(sc), p.created + Math.floor(rnd() * (now - p.created))));
}
for (let i = 0; i < stmts.length; i += 200) await db.batch(stmts.slice(i, i + 200));

// ---------- experiments
type Cond = { slug: string; score: string; op: string; value: number };
async function experiment(o: any, required: string[], conds: Cond[]) {
  const r = await q(`INSERT INTO experiments(title,description,mode,location,map_url,duration_min,online_url,contact,max_participants,audience,status,closed_reason,filter,university,scope,demo,created_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?)`, o.title, o.description, o.mode, o.location || '', o.map_url || '', o.duration, o.online_url || '', 'laboratorio@example.org', o.max ?? null, o.audience, o.status, o.closed_reason ?? null,
    JSON.stringify({ conds: conds.map(c => ({ qid: Q[c.slug].id, score: c.score, op: c.op, value: c.value })) }), 'pisa', o.scope || 'local', now - (o.age || 10) * 86400).run();
  const id = r.meta.last_row_id;
  for (const s of required) await q('INSERT INTO experiment_questionnaires(experiment_id,questionnaire_id) VALUES(?,?)', id, Q[s].id).run();
  const eligible = shuffle(people.filter(p => p !== demo && (o.scope === 'network' || p.university === 'pisa') && (o.mode !== 'in_person' || p.in_person) && required.every(s => p.scores[s]) && conds.every(c => p.scores[c.slug] && OPS[c.op](p.scores[c.slug][c.score], c.value))));
  return { id, eligible };
}
async function slots(eid: number, days: number[], windows: [number, number][], dur: number, gap = 15) {
  const out: { id: number; start: string }[] = [];
  for (const d of days) { const day = romeDay(d); if ([0, 6].includes(weekday(day))) continue;
    for (const [from, to] of windows) for (let t = from * 60; t + dur <= to * 60; t += dur + gap) {
      const start = `${day}T${hhmm(t)}`, r = await q('INSERT OR IGNORE INTO slots(experiment_id,start,end) VALUES(?,?,?)', eid, start, `${day}T${hhmm(t + dur)}`).run();
      if (r.meta.changes) out.push({ id: r.meta.last_row_id, start });
    } }
  return out;
}
const book = (eid: number, p: P, slot: number | null, status: string, daysAgo = 3) => q('INSERT OR IGNORE INTO bookings(experiment_id,participant_id,slot_id,status,created_at) VALUES(?,?,?,?,?)', eid, p.id, slot, status, now - daysAgo * 86400).run();
const today = romeDay(0), DII = "Dipartimento di Ingegneria dell'Informazione, Largo Lucio Lazzarino 1, Pisa";

// 1. in person, open to everyone at Pisa
let e = await experiment({ title: 'Attenzione e memoria visiva', description: 'Un compito al computer in cui vedrai sequenze di immagini e dovrai ricordarle.\nNon serve alcuna preparazione. Porta gli occhiali se li usi.', mode: 'in_person', location: DII + ', stanza B12', duration: 45, max: 24, audience: 'open', status: 'open', age: 16 },
  ['isi'], [{ slug: 'isi', score: 'totale', op: '<=', value: 14 }]);
let sl = await slots(e.id, [-9, -8, -7, -6, -5, -4, -3, -2, -1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10], [[9, 12], [14, 17]], 45);
let past = shuffle(sl.filter(s => s.start < today)), future = sl.filter(s => s.start > today), k = 0;
for (const s of past.slice(0, 9)) await book(e.id, e.eligible[k++], s.id, k % 5 === 0 ? 'noshow' : 'done', 12);
const demoSlot = future[3].start;
await book(e.id, demo, future[3].id, 'booked', 1);
for (const s of shuffle(future.filter(x => x !== future[3])).slice(0, 7)) await book(e.id, e.eligible[k++], s.id, 'booked', 2);

// 2. in person, by invitation only, selected on a score
e = await experiment({ title: 'Sonno e regolazione emotiva', description: 'Studio in presenza con registrazione di segnali fisiologici durante la visione di brevi filmati.\nLa sessione dura circa un\'ora.', mode: 'in_person', location: 'Polo Piagge, Via Giacomo Matteotti 11, Pisa', duration: 60, max: 12, audience: 'invited', status: 'open', age: 8 },
  ['isi', 'psqi'], [{ slug: 'isi', score: 'totale', op: '>=', value: 15 }]);
sl = await slots(e.id, [2, 3, 4, 7, 8, 9], [[10, 13]], 60, 0);
for (const p of e.eligible.filter(p => p.verified).slice(0, 14)) await q('INSERT OR IGNORE INTO invitations(experiment_id,participant_id,created_at) VALUES(?,?,?)', e.id, p.id, now - 5 * 86400).run();
k = 0; for (const s of shuffle(sl).slice(0, 4)) await book(e.id, e.eligible.filter(p => p.verified)[k++], s.id, 'booked', 2);

// 3. online, open to the whole network
e = await experiment({ title: 'Abitudini di sonno degli studenti europei', description: 'Uno studio online di circa 15 minuti, aperto a tutte le università della rete Circle U.\nPuoi farlo quando vuoi, da computer o telefono.', mode: 'online', duration: 15, online_url: 'https://example.org/studio-sonno?id={ID}', audience: 'open', status: 'open', scope: 'network', age: 30 }, ['psqi'], []);
k = 0; for (const p of e.eligible.slice(0, 46)) await book(e.id, p, null, k++ < 31 ? 'done' : 'booked', 3 + Math.floor(rnd() * 20));
await book(e.id, demo, null, 'done', 9);

// 4. online, network, limited places
e = await experiment({ title: 'Ansia sociale e riconoscimento delle emozioni', description: 'Un compito online in cui dovrai riconoscere le emozioni espresse da alcuni volti.\nDurata: circa 25 minuti.', mode: 'online', duration: 25, online_url: 'https://example.org/volti?id={ID}', max: 60, audience: 'open', status: 'open', scope: 'network', age: 12 }, ['lsas'], []);
k = 0; for (const p of e.eligible.slice(0, 21)) await book(e.id, p, null, k++ < 9 ? 'done' : 'booked', 2 + Math.floor(rnd() * 8));

// 5. finished and full
e = await experiment({ title: 'Stress e qualità del sonno – studio pilota', description: 'Studio pilota concluso.', mode: 'in_person', location: DII + ', stanza B12', duration: 30, max: 6, audience: 'open', status: 'closed', closed_reason: 'auto', age: 45 }, ['isi'], []);
sl = await slots(e.id, [-30, -29, -28], [[9, 11]], 30, 0); k = 0;
for (const s of sl.slice(0, 5)) await book(e.id, e.eligible[k++], s.id, 'done', 35);
await book(e.id, demo, sl[5].id, 'done', 35);

// 6. a draft, to show how an experiment is prepared
await experiment({ title: 'Risposta fisiologica a stimoli fobici', description: 'Bozza: da completare con criteri e orari.', mode: 'in_person', location: 'Polo Piagge, Via Giacomo Matteotti 11, Pisa', duration: 50, max: 20, audience: 'invited', status: 'draft', age: 1 }, [], []);

const c = async (t: string, w = '') => (await q(`SELECT COUNT(*) n FROM ${t} ${w}`).first())!.n;
console.log(`Demo data ready: ${await c('participants', 'WHERE demo=1')} participants in ${Object.keys(COUNTS).length} universities, ${await c('responses')} questionnaire answers, ${await c('experiments', 'WHERE demo=1')} experiments, ${await c('bookings')} bookings.`);
process.stdout.on('error', () => {});
console.log(`Demo participant login → code: DEMO2026   password: sperimentiamo-demo   (booked for ${demoSlot.replace('T', ' at ')})`);
db.close();
