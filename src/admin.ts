import { Hono } from 'hono';
import { html, raw } from 'hono/html';
import { page, questionnaireForm, ICON } from './ui';
import { MAP_W, MAP_H, mapXY } from './europe';
import { Ctx, Env, all, one, run, now, nowRome, fmtSlot, fmtDay, fmtDate, rateLimit, ipLimit, safeEqual, createSession, loadSession, destroySession, SIGN, origin,
  expId, evalFilter, expMeta, syncCapacity, activeBookings, OPS, csvCell, Filter, UNIVERSITIES, uniName, homeUni, mapsUrl, calToken } from './lib';
import { parseQuestionnaire, ParseError, itemsOf, Definition } from './qparse';

const app = new Hono<{ Bindings: Env; Variables: any }>();
const ap = (c: Ctx, title: string, body: any, o: any = {}) => page(c, title, body, { area: 'admin', ...o });
const back = (c: Ctx, path: string, key: 'ok' | 'err', msg: string) => c.redirect(`${path}${path.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(msg)}`);

const loginForm = (c: Ctx, error?: string) => page(c, 'Admin', html`<h1>Accesso amministratore</h1><form method="post" action="/admin/login" class="card">
  <label>Password</label><input type="password" name="password" required autocomplete="current-password"><button>Accedi</button></form>`, { error });
app.get('/login', c => loginForm(c));
app.post('/login', async c => {
  if (!(await ipLimit(c, 'admin', 10, 900)) || !(await rateLimit(c, 'admin', 30, 900))) return loginForm(c, 'Troppi tentativi. Riprova tra 15 minuti.');
  const f = await c.req.parseBody();
  if (!c.env.ADMIN_PASSWORD || !(await safeEqual(String(f.password || ''), c.env.ADMIN_PASSWORD))) return loginForm(c, 'Password non corretta.');
  await run(c, "DELETE FROM login_attempts WHERE key='admin'");
  await createSession(c, 'admin', null);
  return c.redirect('/admin');
});
app.use('*', async (c, next) => { if (!(await loadSession(c as any, 'admin'))) return c.redirect('/admin/login'); await next(); });
app.post('/logout', async c => { await destroySession(c, 'admin'); return c.redirect('/admin/login'); });

/** Queue the same email for many participants in few database round-trips. */
async function mailMany(c: Ctx, pids: number[], subject: string, body: string) {
  const payload = JSON.stringify({ subject, body: body + SIGN }), t = now();
  for (let i = 0; i < pids.length; i += 80)
    await c.env.DB.batch(pids.slice(i, i + 80).map(p => c.env.DB.prepare("INSERT INTO mail_jobs(kind,participant_id,payload,created_at) VALUES('mail',?,?,?)").bind(p, payload, t)));
}

// ---------- overview: who is in the pool, and how many would match ----------
app.get('/', async c => {
  const url = new URL(c.req.url), sp = url.searchParams, home = homeUni(c.env);
  const fUni = UNIVERSITIES.some(u => u.id === sp.get('uni')) ? sp.get('uni')! : '', fInp = sp.get('inp') === '1', fVer = sp.get('ver') === '1';
  const sc = sp.getAll('c_score'), op = sp.getAll('c_op'), val = sp.getAll('c_value'), conds: { qid: number; score: string; op: string; value: number }[] = [];
  sc.forEach((x, i) => { const [qid, score] = x.split('|'); if (qid && score && OPS[op[i]] && val[i] !== '' && val[i] !== undefined && isFinite(+val[i])) conds.push({ qid: +qid, score, op: op[i], value: +val[i] }); });
  const qs = (await all(c, 'SELECT q.id,q.title,v.definition FROM questionnaires q JOIN questionnaire_versions v ON v.questionnaire_id=q.id AND v.version=q.version WHERE q.active=1 ORDER BY q.title')).map(q => ({ ...q, def: JSON.parse(q.definition) as Definition }));
  const scoreOpts = qs.flatMap(q => q.def.scores.map(s => ({ v: `${q.id}|${s.name}`, label: `${q.title} – ${s.name}` })));
  const ps = await all(c, "SELECT id,in_person,email_verified,university FROM participants WHERE status='active'");
  const latest = new Map<number, Map<number, any>>();
  for (const r of await all(c, 'SELECT r.participant_id p, r.questionnaire_id q, r.scores FROM responses r JOIN (SELECT MAX(id) m FROM responses GROUP BY participant_id, questionnaire_id) x ON r.id=x.m')) {
    if (!latest.has(r.p)) latest.set(r.p, new Map());
    latest.get(r.p)!.set(r.q, JSON.parse(r.scores));
  }
  // Everything except the university filter, so the map and the table can compare universities.
  const passes = (p: any) => (!fInp || p.in_person) && (!fVer || p.email_verified) && conds.every(cd => { const v = latest.get(p.id)?.get(cd.qid)?.[cd.score]; return v !== null && v !== undefined && OPS[cd.op](v, cd.value); });
  const base = ps.filter(passes), matched = base.filter(p => !fUni || p.university === fUni), pool = ps.filter(p => !fUni || p.university === fUni);
  const perUni = UNIVERSITIES.map(u => ({ ...u, home: u.id === home, total: ps.filter(p => p.university === u.id).length, match: base.filter(p => p.university === u.id).length }));
  const maxUni = Math.max(1, ...perUni.map(u => u.total));
  const link = (extra: Record<string, string | null>, addCond?: [string, string, number][]) => { const u = new URLSearchParams(sp); for (const [k, v] of Object.entries(extra)) v === null ? u.delete(k) : u.set(k, v);
    if (addCond) { u.delete('c_score'); u.delete('c_op'); u.delete('c_value'); for (const [a2, b2, c2] of addCond) { u.append('c_score', a2); u.append('c_op', b2); u.append('c_value', String(c2)); } } return '/admin?' + u.toString(); };

  // Per questionnaire: how many of the matching people filled it, and how their main score is distributed.
  const RAMP = ['#b9d4f4', '#7fb0ea', '#3f88dd', '#1a5fb4', '#0d3f7d'];
  const qCards = qs.map(q => {
    const main = q.def.scores.find(s => s.name === 'totale') || q.def.scores[0];
    const vals = matched.map(p => latest.get(p.id)?.get(q.id)).filter(Boolean).map(s => (main ? s[main.name] : null));
    const nums = vals.filter(v => v !== null && v !== undefined) as number[];
    let hist: any = html`<p class="mute small">Nessuna compilazione tra le persone selezionate.</p>`;
    if (main && nums.length) {
      const lo = Math.min(...nums), hi = Math.max(...nums), nb = Math.min(14, Math.max(1, Math.round(hi - lo) + 1)), w = (hi - lo + 1) / nb;
      const bins = Array(nb).fill(0); for (const v of nums) bins[Math.min(nb - 1, Math.floor((v - lo) / w))]++;
      const top = Math.max(...bins), sorted = [...nums].sort((x, y) => x - y), med = sorted[Math.floor(sorted.length / 2)];
      const range = (i: number) => { const f = Math.ceil(lo + i * w), t = Math.ceil(lo + (i + 1) * w) - 1; return f >= t ? `${f}` : `${f}–${t}`; };
      hist = html`<div class="hist" role="img" aria-label="Distribuzione del punteggio ${main.name}: da ${lo} a ${hi}, mediana ${med}"><span class="ymax">${top}</span>
        ${bins.map((n, i) => html`<div data-tip="Punteggio ${range(i)}: ${n} ${n === 1 ? 'persona' : 'persone'}"><i style="height:${(100 * n) / top}%"></i></div>`)}</div>
        <div class="histaxis"><span>${lo}</span><span>punteggio ${main.name} · mediana <b>${med}</b></span><span>${hi}</span></div>`;
    }
    const bands = (q.def.bands || []).filter(bd => bd.score === main?.name).map((bd, i) => ({ ...bd, n: nums.filter(v => v >= bd.min && v <= bd.max).length, color: RAMP[Math.min(i, RAMP.length - 1)] }));
    const bl = (bd: any) => link({}, [[`${q.id}|${main!.name}`, '>=', bd.min], [`${q.id}|${main!.name}`, '<=', bd.max]]);
    return html`<section class="panel qstat"><header><h3>${q.title}</h3><p><b>${vals.length}</b> compilazioni <span class="mute">· ${matched.length ? Math.round((100 * vals.length) / matched.length) : 0}% di ${matched.length}</span></p></header>${hist}
      ${bands.length && nums.length ? html`<h4>Fasce di punteggio</h4><div class="bandbar">${bands.filter(bd => bd.n).map(bd => html`<a href="${bl(bd)}" style="flex:${bd.n};background:${bd.color}" data-tip="${bd.label} (${bd.min}–${bd.max}): ${bd.n} persone" aria-label="${bd.label}: ${bd.n}"></a>`)}</div>
        <ul class="legend">${bands.map(bd => html`<li><a href="${bl(bd)}" title="Filtra su questa fascia"><i style="background:${bd.color}"></i><span>${bd.label} <small>${bd.min}–${bd.max}</small></span><b>${bd.n}</b></a></li>`)}</ul>` : ''}</section>`;
  });

  const s = await one(c, `SELECT (SELECT COUNT(*) FROM mail_jobs WHERE status IN ('pending','leased')) mq, (SELECT COUNT(*) FROM mail_jobs WHERE status='failed') mf, (SELECT value FROM settings WHERE key='agent_last_seen') seen`);
  const age = s.seen ? now() - +s.seen : null;
  const up = await all(c, `SELECT b.participant_id, b.experiment_id, s.start, e.title, e.location FROM bookings b JOIN slots s ON s.id=b.slot_id JOIN experiments e ON e.id=b.experiment_id
    WHERE b.status='booked' AND s.start>=? ORDER BY s.start LIMIT 10`, nowRome().slice(0, 10));
  const condRows: any[] = [...conds, null, null, null].slice(0, Math.max(conds.length + 1, 2));
  const filtered = fUni || fInp || fVer || conds.length;

  // Map: one circle per university. Filled = people matching the filters, outline = everyone enrolled there.
  const maxR = Math.max(1, ...perUni.map(u => u.total)), rad = (n: number) => (n ? 5 + 21 * Math.sqrt(n / maxR) : 0);
  const LBL: Record<string, [number, number, string]> = { pisa: [0, 1, 'middle'], paris: [-1, 0, 'end'], london: [-1, 0, 'end'], louvain: [1, 0, 'start'], berlin: [1, 0, 'start'], aarhus: [1, 0, 'start'], oslo: [1, 0, 'start'], vienna: [1, 0, 'start'], belgrade: [1, 0, 'start'] };
  const ranked = [...perUni].sort((x, y) => y.match - x.match || y.total - x.total);
  const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : 0);
  const inp = matched.filter(p => p.in_person).length, ver = matched.filter(p => p.email_verified).length, both = matched.filter(p => p.in_person && p.email_verified).length;
  const chips = [fUni ? ['Università: ' + uniName(fUni), link({ uni: null })] : null, fInp ? ['Disponibili in presenza', link({ inp: null })] : null, fVer ? ['Email confermata', link({ ver: null })] : null,
    ...conds.map((cd, i) => [`${scoreOpts.find(o => o.v === `${cd.qid}|${cd.score}`)?.label || cd.score} ${cd.op} ${cd.value}`, link({}, conds.filter((_, j) => j !== i).map(x => [`${x.qid}|${x.score}`, x.op, x.value] as [string, string, number]))])].filter(Boolean) as string[][];

  return ap(c, 'Prospetto', html`<div class="pagehead"><div><h1>Prospetto degli iscritti</h1><p class="sub">Quante persone potrebbero partecipare a uno studio, in base a sede, disponibilità e punteggi.</p></div>
    <a class="btn" href="/admin/experiments/new">Nuovo esperimento</a></div>
  <form method="get" action="/admin" class="filterbar"><div class="fb-col"><label for="f_uni">Università</label><select id="f_uni" name="uni"><option value="">Tutta la rete Circle U.</option>${UNIVERSITIES.map(u => html`<option value="${u.id}" ${u.id === fUni ? 'selected' : ''}>${u.name}</option>`)}</select>
      <div class="toggles"><label class="toggle"><input type="checkbox" name="inp" value="1" ${fInp ? 'checked' : ''}><span>In presenza</span></label><label class="toggle"><input type="checkbox" name="ver" value="1" ${fVer ? 'checked' : ''}><span>Email confermata</span></label></div></div>
    <div class="fb-col grow"><label>Soglie sui punteggi <small>vale l'ultima compilazione; chi non ha compilato non viene contato</small></label>
      ${condRows.map(cd => html`<div class="condrow"><select name="c_score" aria-label="Punteggio"><option value="">${cd ? '— rimuovi —' : 'Aggiungi una soglia…'}</option>${scoreOpts.map(o => html`<option value="${o.v}" ${cd && `${cd.qid}|${cd.score}` === o.v ? 'selected' : ''}>${o.label}</option>`)}</select>
        <select name="c_op" aria-label="Confronto">${Object.keys(OPS).map(o => html`<option ${cd?.op === o ? 'selected' : ''}>${o}</option>`)}</select><input type="number" step="any" name="c_value" aria-label="Valore" placeholder="valore" value="${cd?.value ?? ''}"></div>`)}</div>
    <div class="fb-col end"><button>Applica</button></div></form>
  ${chips.length ? html`<p class="activechips">${chips.map(([t, href]) => html`<a href="${href}" title="Rimuovi questo filtro">${t} <span aria-hidden="true">×</span></a>`)}<a class="clear" href="/admin">Azzera tutto</a></p>` : ''}

  <div class="kpis"><div class="kpi hero"><span>${filtered ? 'Corrispondono ai filtri' : 'Iscritti'}</span><b>${matched.length}</b><small>${filtered ? html`${pct(matched.length, ps.length)}% dei ${ps.length} iscritti nella rete` : html`in ${perUni.filter(u => u.total).length} università`}</small></div>
    <div class="kpi"><span>Disponibili in presenza</span><b>${inp}</b><small>${pct(inp, matched.length)}% della selezione</small></div>
    <div class="kpi"><span>Raggiungibili via email</span><b>${ver}</b><small>${pct(ver, matched.length)}% ha confermato l'indirizzo</small></div>
    <div class="kpi"><span>Invitabili in presenza</span><b>${both}</b><small>in presenza e con email confermata</small></div></div>

  <div class="cols stretch"><section class="panel"><header><h3>Rete Circle U.</h3><p class="mapkey"><span><i class="k1"></i>${filtered ? 'corrispondono' : 'iscritti'}</span>${filtered ? html`<span><i class="k2"></i>tutti gli iscritti della sede</span>` : ''}<span><i class="k3"></i>la tua sede</span></p></header>
      <div class="map"><img src="/europe.svg" alt="" width="${MAP_W}" height="${MAP_H}"><svg viewBox="0 0 ${MAP_W} ${MAP_H}" role="img" aria-label="Mappa delle università della rete con il numero di persone per sede">
        ${[...perUni].sort((x, y) => y.total - x.total).map(u => { const [x, y] = mapXY(u.lat, u.lon), r = rad(u.match), rt = rad(u.total), [dx, dy, anchor] = LBL[u.id] || [1, 0, 'start'], off = Math.max(r, filtered ? rt : 0, 5) + 5;
          return html`<a href="${link({ uni: u.id === fUni ? null : u.id })}" data-tip="${u.name}: ${u.match}${filtered ? ` su ${u.total} iscritti` : ' iscritti'}">
            ${filtered ? html`<circle class="tot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${rt.toFixed(1)}"/>` : ''}<circle class="dot ${u.home ? 'home' : ''}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${Math.max(r, 3).toFixed(1)}"/>
            <text x="${(x + dx * off).toFixed(1)}" y="${(y + (dy ? off + 11 : 4)).toFixed(1)}" text-anchor="${anchor}">${u.city} <tspan>${u.match}</tspan></text></a>`; })}</svg></div>
      <p class="mute small">Gli esperimenti in presenza restano locali; quelli online possono essere aperti a tutta la rete.</p></section>
    <section class="panel"><header><h3>Per università</h3><p class="mute small">${filtered ? 'Persone che corrispondono, sul totale della sede' : 'Iscritti per sede'}</p></header>
      <ul class="rank">${ranked.map(u => html`<li><a href="${link({ uni: u.id === fUni ? null : u.id })}" ${u.id === fUni ? raw('aria-current="true"') : ''} data-tip="${u.name}: ${u.match}${filtered ? ` su ${u.total}` : ''}">
        <span class="rn">${u.name}${u.home ? html`<em>la tua</em>` : ''}</span><span class="rv"><b>${u.match}</b>${filtered ? html`<small>/ ${u.total}</small>` : ''}</span>
        <span class="rb"><i style="width:${(100 * u.total) / maxUni}%"></i><b style="width:${(100 * u.match) / maxUni}%"></b></span></a></li>`)}</ul></section></div>

  <h2 class="sec-t">Questionari ${filtered ? html`<span class="mute">· tra le ${matched.length} persone selezionate</span>` : ''}</h2>
  ${qCards.length ? html`<div class="cols even">${qCards}</div>` : html`<div class="empty"><p class="mute">Nessun questionario attivo.</p></div>`}

  <div class="cols"><section><h2 class="sec-t">Prossime sessioni</h2>
  ${up.length ? html`<div class="tablewrap"><table class="stack"><tr><th>Quando</th><th>Esperimento</th><th>Codice</th></tr>${await Promise.all(up.map(async b => html`<tr><td><b>${fmtSlot(b.start)}</b></td>
    <td><a href="/admin/experiments/${b.experiment_id}?tab=partecipanti">${b.title}</a><br><span class="mute small">${b.location}</span></td><td data-l="Codice"><span class="idcode sm">${await expId(c.env, b.experiment_id, b.participant_id)}</span></td></tr>`))}</table></div>`
    : html`<div class="empty"><p class="mute">Nessuna sessione prenotata.</p></div>`}</section>
  <section><h2 class="sec-t">Servizi</h2>
    <div class="panel svc"><p><span class="led ${age !== null && age < 300 ? 'ok' : 'off'}"></span><b>Invio email</b> ${age === null ? 'agente mai collegato' : age < 300 ? 'agente collegato' : `agente non collegato da ${Math.round(age / 60)} min`}</p>
      <p class="mute small"><b>${s.mq}</b> email in coda${s.mf ? html` · ${s.mf} non inviabili` : ''}. Restano in coda finché il server dell'Università non è collegato.</p></div>
    <div class="panel svc"><p>${ICON.cal} <b>Calendario</b> tutte le sessioni</p><p class="mute small">Aggiungilo in Google Calendar da “Altri calendari → Da URL”.</p>
      <input type="text" readonly data-select value="${origin(c)}/cal/all/${await calToken(c.env, 'all')}.ics" aria-label="Indirizzo del calendario"></div></section></div>`, { wide: true });
});
app.get('/settings', async c => {
  const s = await one(c, "SELECT value FROM settings WHERE key='privacy_text'");
  return ap(c, 'Impostazioni', html`<h1>Impostazioni</h1><form method="post" action="/admin/privacy" class="card"><h2>Informativa privacy</h2><p class="mute">Mostrata ai partecipanti all'iscrizione e dalla pagina iniziale.</p>
    <textarea name="text" style="min-height:16rem">${s?.value || ''}</textarea><button>Salva</button></form>`);
});
app.post('/privacy', async c => { await run(c, "INSERT OR REPLACE INTO settings(key,value) VALUES('privacy_text',?)", String((await c.req.parseBody()).text || '').slice(0, 50000)); return back(c, '/admin/settings', 'ok', 'Informativa salvata.'); });

// ---------- experiments ----------
const statusTag = (e: any) => e.status === 'open' ? html`<span class="tag open">Aperto</span>` : e.status === 'closed' ? html`<span class="tag closed">Chiuso${e.closed_reason === 'auto' ? ' (posti esauriti)' : ''}</span>` : html`<span class="tag">Bozza</span>`;
const expForm = (e: any, action: string) => html`<form method="post" action="${action}" enctype="multipart/form-data" class="card">
  <label>Titolo</label><input type="text" name="title" required maxlength="200" value="${e.title || ''}">
  <label>Descrizione</label><textarea name="description" maxlength="10000">${e.description || ''}</textarea>
  <label>Immagine (JPG, PNG o WebP, max 1,5 MB)${e.image_type ? ' – lascia vuoto per tenere quella attuale' : ''}</label><input type="file" name="image" accept="image/jpeg,image/png,image/webp">
  <div class="row"><div><label>Modalità</label><select name="mode"><option value="in_person" ${e.mode !== 'online' ? 'selected' : ''}>In presenza</option><option value="online" ${e.mode === 'online' ? 'selected' : ''}>Online</option></select></div>
  <div><label>Durata circa (minuti)</label><input type="number" name="duration_min" min="1" max="600" required value="${e.duration_min || 60}"></div>
  <div><label>Numero massimo di partecipanti</label><input type="number" name="max_participants" min="1" value="${e.max_participants ?? ''}" placeholder="vuoto = senza limite"></div></div>
  <label>Luogo (in presenza)</label><input type="text" name="location" maxlength="300" value="${e.location || ''}" placeholder="es. Dipartimento di Ingegneria dell'Informazione, Largo Lazzarino 1, stanza B12">
  <label>Link Google Maps (facoltativo)</label><input type="url" name="map_url" maxlength="500" value="${e.map_url || ''}" placeholder="https://maps.app.goo.gl/…"><p class="hint">Se lo lasci vuoto, i partecipanti trovano comunque un link che cerca l'indirizzo scritto sopra.</p>
  <label>Link (online) – <code>{ID}</code> viene sostituito dal codice del partecipante</label><input type="url" name="online_url" maxlength="500" value="${e.online_url || ''}">
  <label>Contatto dello sperimentatore (visibile ai partecipanti)</label><input type="text" name="contact" maxlength="200" value="${e.contact || ''}">
  <label>Aperto a</label><select name="scope"><option value="local" ${e.scope !== 'network' ? 'selected' : ''}>Solo gli iscritti della mia università</option><option value="network" ${e.scope === 'network' ? 'selected' : ''}>Tutta la rete Circle U. (solo esperimenti online)</option></select>
  <label>Chi può vederlo</label><select name="audience"><option value="invited" ${e.audience !== 'open' ? 'selected' : ''}>Solo i partecipanti invitati</option><option value="open" ${e.audience === 'open' ? 'selected' : ''}>Tutti gli iscritti</option></select>
  <button>Salva</button></form>`;
async function readExp(c: Ctx) {
  const f = await c.req.parseBody();
  const v: any = { title: String(f.title || '').trim().slice(0, 200), description: String(f.description || '').slice(0, 10000), mode: f.mode === 'online' ? 'online' : 'in_person',
    duration_min: Math.min(600, Math.max(1, parseInt(f.duration_min as string) || 60)), max_participants: f.max_participants ? Math.max(1, parseInt(f.max_participants as string)) : null,
    location: String(f.location || '').slice(0, 300), online_url: /^https?:\/\//.test(String(f.online_url || '')) ? String(f.online_url).slice(0, 500) : '',
    contact: String(f.contact || '').slice(0, 200), audience: f.audience === 'open' ? 'open' : 'invited',
    map_url: /^https:\/\//.test(String(f.map_url || '')) ? String(f.map_url).slice(0, 500) : '', scope: f.mode === 'online' && f.scope === 'network' ? 'network' : 'local' };
  const img = f.image as any;
  if (img && typeof img === 'object' && img.size > 0) {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(img.type) || img.size > 1500000) return { error: 'Immagine non valida: serve JPG, PNG o WebP sotto 1,5 MB.' };
    v.image = await img.arrayBuffer(); v.image_type = img.type;
  }
  return v.title ? { v } : { error: 'Il titolo è obbligatorio.' };
}
app.get('/experiments', async c => {
  const es = await all(c, "SELECT e.id,e.title,e.mode,e.status,e.closed_reason,e.max_participants,(SELECT COUNT(*) FROM bookings b WHERE b.experiment_id=e.id AND b.status!='cancelled') n FROM experiments e ORDER BY e.id DESC");
  return ap(c, 'Esperimenti', html`<div class="actions" style="justify-content:space-between"><h1 style="margin:0">Esperimenti</h1><a class="btn" href="/admin/experiments/new">Nuovo esperimento</a></div>
  ${es.length ? '' : html`<div class="card" style="margin-top:1rem"><p class="mute">Non hai ancora creato esperimenti.</p></div>`}
  <div class="tablewrap" style="margin-top:1rem;${es.length ? '' : 'display:none'}"><table><tr><th>Titolo</th><th>Modalità</th><th>Stato</th><th>Partecipanti</th></tr>
  ${es.map(e => html`<tr><td><a href="/admin/experiments/${e.id}">${e.title}</a></td><td>${e.mode === 'online' ? 'Online' : 'In presenza'}</td><td>${statusTag(e)}</td><td>${e.n}${e.max_participants ? ' / ' + e.max_participants : ''}</td></tr>`)}</table></div>`);
});
app.get('/experiments/new', c => ap(c, 'Nuovo esperimento', html`<a class="backlink" href="/admin/experiments">← Esperimenti</a><h1>Nuovo esperimento</h1><p class="mute">Dopo il salvataggio potrai scegliere questionari, criteri e orari, e poi aprirlo.</p>${expForm({}, '/admin/experiments')}`));
app.post('/experiments', async c => {
  const r = await readExp(c);
  if (r.error) return back(c, '/admin/experiments/new', 'err', r.error);
  const v = r.v;
  const res = await run(c, 'INSERT INTO experiments(title,description,mode,duration_min,max_participants,location,online_url,contact,audience,map_url,scope,university,image,image_type,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    v.title, v.description, v.mode, v.duration_min, v.max_participants, v.location, v.online_url, v.contact, v.audience, v.map_url, v.scope, homeUni(c.env), v.image ?? null, v.image_type ?? null, now());
  return back(c, `/admin/experiments/${res.meta.last_row_id}`, 'ok', 'Esperimento creato come bozza. Scegli criteri e orari, poi aprilo.');
});

/** Evaluate every participant against the experiment's criteria. */
async function matching(c: Ctx, e: any) {
  const m = await expMeta(c, e);
  const qids = [...new Set([...m.required, ...m.filter.conds.map(x => x.qid)])];
  // Local experiments consider only the experiment's own university; network ones consider everybody.
  const ps = await all(c, "SELECT id,in_person,email_verified,notify,university FROM participants WHERE status='active' AND (?1='network' OR university=?2)", e.scope, e.university);
  const latest = new Map<number, Map<number, any>>();
  if (qids.length) {
    const ph = qids.map(() => '?').join(',');
    for (const r of await all(c, `SELECT r.participant_id p, r.questionnaire_id q, r.scores FROM responses r JOIN (SELECT MAX(id) m FROM responses WHERE questionnaire_id IN (${ph}) GROUP BY participant_id, questionnaire_id) x ON r.id=x.m`, ...qids)) {
      if (!latest.has(r.p)) latest.set(r.p, new Map());
      latest.get(r.p)!.set(r.q, { scores: JSON.parse(r.scores) });
    }
  }
  const eligible: any[] = [], potential: any[] = [];
  for (const p of ps) { const ev = evalFilter(m.filter, m.inPerson, p, latest.get(p.id) || new Map(), m.required); if (ev.eligible) eligible.push(p); else if (ev.pass) potential.push(p); }
  return { eligible, potential, total: ps.length };
}

app.get('/experiments/:id/image', async c => {
  const e = await one(c, 'SELECT image, image_type FROM experiments WHERE id=?', +c.req.param('id'));
  return e?.image ? new Response(new Uint8Array(e.image as any), { headers: { 'Content-Type': e.image_type } }) : c.notFound();
});
app.get('/experiments/:id', async c => {
  const id = +c.req.param('id'), e = await one(c, 'SELECT * FROM experiments WHERE id=?', id);
  if (!e) return c.redirect('/admin/experiments');
  const base = `/admin/experiments/${id}`, TABS = [['riepilogo', 'Riepilogo'], ['dettagli', 'Dettagli'], ['criteri', 'Criteri e inviti'], ...(e.mode === 'in_person' ? [['orari', 'Orari']] : []), ['partecipanti', 'Partecipanti']];
  const tab = TABS.some(t => t[0] === c.req.query('tab')) ? c.req.query('tab')! : 'riepilogo';
  const m = await expMeta(c, e), n = await activeBookings(c, id);
  const bLabel: any = { booked: 'Prenotato', done: 'Completato', noshow: 'Assente', cancelled: 'Annullato' };
  const stBtn = (st: string, label: string, cls = '', confirm = '') => html`<form method="post" action="${base}/status"><input type="hidden" name="status" value="${st}"><button class="${cls}" ${confirm ? raw(`data-confirm="${confirm}"`) : ''}>${label}</button></form>`;
  let body: any;

  if (tab === 'riepilogo') {
    const free = e.mode === 'in_person' ? (await one(c, "SELECT COUNT(*) n FROM slots s WHERE s.experiment_id=? AND s.start>? AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.slot_id=s.id AND b.status!='cancelled')", id, nowRome()))!.n : null;
    const invited = (await one(c, 'SELECT COUNT(*) n FROM invitations WHERE experiment_id=?', id))!.n;
    const done = (await one(c, "SELECT COUNT(*) n FROM bookings WHERE experiment_id=? AND status='done'", id))!.n;
    const todo: any[] = [];
    if (e.status === 'draft') todo.push(html`L'esperimento è una <b>bozza</b>: i partecipanti non lo vedono finché non lo apri.`);
    if (e.mode === 'in_person' && free === 0) todo.push(html`Non ci sono orari liberi: <a href="${base}?tab=orari">aggiungi dei turni</a>.`);
    if (e.mode === 'online' && !e.online_url) todo.push(html`Manca il link dell'esperimento online: <a href="${base}?tab=dettagli">aggiungilo nei dettagli</a>.`);
    if (e.audience === 'invited' && invited === 0 && e.status === 'open') todo.push(html`È visibile solo agli invitati, ma non hai ancora invitato nessuno: <a href="${base}?tab=criteri">invia gli inviti</a>.`);
    body = html`${todo.length ? html`<div class="notice">${todo.map(t => html`<div>${t}</div>`)}</div>` : ''}
    <div class="stats"><div class="stat"><b>${n}${e.max_participants ? html`<span> / ${e.max_participants}</span>` : ''}</b><span>partecipanti${e.max_participants ? '' : ' (senza limite)'}</span></div>
      <div class="stat"><b>${done}</b><span>completati</span></div><div class="stat"><b>${invited}</b><span>invitati</span></div>${free === null ? '' : html`<div class="stat"><b>${free}</b><span>orari liberi</span></div>`}</div>
    <div class="card"><div class="actions">${e.status === 'open' ? stBtn('closed', 'Chiudi l\'esperimento', 'danger', 'Chiudere l\'esperimento? Nessuno potrà più prenotarsi finché non lo riapri.') : stBtn('open', e.status === 'draft' ? 'Apri l\'esperimento' : 'Riapri l\'esperimento')}
      <a class="btn sec" href="${base}/export.csv">Scarica i dati (CSV)</a>
      ${n === 0 ? html`<form method="post" action="${base}/delete" data-confirm="Eliminare definitivamente questo esperimento?"><button class="danger">Elimina</button></form>` : ''}</div>
      <p class="hint">Si chiude da solo quando raggiunge il numero massimo di partecipanti; se qualcuno annulla, si riapre.</p></div>`;
  } else if (tab === 'dettagli') {
    body = html`${e.image_type ? html`<img src="${base}/image" alt="" style="max-width:260px;border-radius:10px;margin-bottom:1rem">` : ''}${expForm(e, base)}`;
  } else if (tab === 'criteri') {
    const qs = await all(c, 'SELECT q.id,q.title,q.active,v.definition FROM questionnaires q JOIN questionnaire_versions v ON v.questionnaire_id=q.id AND v.version=q.version ORDER BY q.title');
    const scoreOpts = qs.flatMap(q => (JSON.parse(q.definition) as Definition).scores.map(s => ({ v: `${q.id}|${s.name}`, label: `${q.title} – ${s.name}` })));
    const mt = await matching(c, e), invited = (await one(c, 'SELECT COUNT(*) n FROM invitations WHERE experiment_id=?', id))!.n;
    const conds: any[] = [...m.filter.conds, null];
    body = html`<form method="post" action="${base}/criteria" class="card"><h2>Questionari richiesti</h2><p class="hint">Vanno compilati prima di poter partecipare.</p>
      ${qs.length ? qs.map(q => html`<label class="inline"><input type="checkbox" name="req" value="${q.id}" ${m.required.includes(q.id) ? 'checked' : ''}> ${q.title}${q.active ? '' : ' (non attivo)'}</label>`) : html`<p class="mute">Nessun questionario caricato.</p>`}
      <h2>Criteri sui punteggi</h2><p class="hint">Devono valere tutti. Vale l'ultima compilazione di ogni questionario.${e.mode === 'in_person' ? ' Essendo in presenza, contano solo gli iscritti disponibili in presenza.' : ''}</p>
      ${conds.map(cd => html`<div class="condrow"><select name="c_score" aria-label="Punteggio"><option value="">${cd ? '— rimuovi —' : 'Aggiungi un criterio…'}</option>${scoreOpts.map(o => html`<option value="${o.v}" ${cd && `${cd.qid}|${cd.score}` === o.v ? 'selected' : ''}>${o.label}</option>`)}</select>
        <select name="c_op" aria-label="Confronto">${Object.keys(OPS).map(o => html`<option ${cd?.op === o ? 'selected' : ''}>${o}</option>`)}</select>
        <input type="number" step="any" name="c_value" aria-label="Valore" placeholder="valore" value="${cd?.value ?? ''}"></div>`)}
      <button>Salva criteri</button></form>
    <form method="post" action="${base}/invite" class="card" data-confirm="Inviare gli inviti via email?"><h2>Inviti</h2>
      <div class="stats"><div class="stat"><b>${mt.eligible.length}</b><span>rispettano tutti i criteri</span></div><div class="stat"><b>${mt.potential.length}</b><span>devono ancora compilare un questionario</span></div><div class="stat"><b>${invited}</b><span>già invitati</span></div></div>
      <label class="inline"><input type="checkbox" name="include_missing" value="1"> Invita anche chi deve ancora compilare i questionari richiesti</label>
      <label for="inv_n">Quanti invitare</label><input id="inv_n" class="short" type="number" name="n" min="1" placeholder="tutti"><p class="hint">Scelti a caso tra chi non è ancora stato invitato. Riceve l'email solo chi ha confermato l'indirizzo e accetta gli inviti. Il messaggio è generico e non cita l'esperimento.</p>
      <button ${e.status === 'open' ? '' : 'disabled'}>Invia inviti</button>${e.status === 'open' ? '' : html` <span class="hint">Apri prima l'esperimento.</span>`}</form>`;
  } else if (tab === 'orari') {
    const slots = await all(c, "SELECT s.*, (SELECT COUNT(*) FROM bookings b WHERE b.slot_id=s.id AND b.status!='cancelled') taken FROM slots s WHERE s.experiment_id=? ORDER BY s.start", id);
    const days = [...new Set(slots.map(s => s.start.slice(0, 10)))], t = nowRome();
    body = html`<form method="post" action="${base}/slots" class="card"><h2>Aggiungi disponibilità</h2><p class="hint">Indica quando sei disponibile: la fascia viene divisa in turni da ${e.duration_min} minuti.</p>
      <div class="row"><div><label for="sl_d">Giorno</label><input id="sl_d" type="date" name="date" required min="${t.slice(0, 10)}"></div><div><label for="sl_f">Dalle</label><input id="sl_f" type="time" name="from" required></div><div><label for="sl_t">Alle</label><input id="sl_t" type="time" name="to" required></div>
      <div><label for="sl_g">Pausa tra i turni (min)</label><input id="sl_g" type="number" name="gap" min="0" max="240" value="0"></div></div><button>Aggiungi turni</button></form>
    <div class="card"><h2>Nel tuo calendario</h2><p class="hint">Le sessioni prenotate compaiono nel tuo calendario con il codice del partecipante, e si aggiornano da sole. In Google Calendar: <b>Altri calendari → Da URL</b> e incolla questo indirizzo.</p>
      <input type="text" readonly value="${origin(c)}/cal/exp/${id}/${await calToken(c.env, 'exp:' + id)}.ics" data-select aria-label="Indirizzo del calendario">
      <div class="actions" style="margin-top:.7rem"><a class="btn small sec" href="/cal/exp/${id}/${await calToken(c.env, 'exp:' + id)}.ics">Scarica il file .ics</a></div>
      <p class="hint">Chi conosce questo indirizzo può leggere gli orari e i codici (mai nomi o email): non condividerlo.</p></div>
    ${days.length ? days.map(d => html`<p class="daygroup">${fmtDay(d)}</p><div class="tablewrap"><table>${slots.filter(s => s.start.startsWith(d)).map(s => html`<tr><td>${s.start.slice(11)} – ${s.end.slice(11)}</td>
      <td>${s.taken ? html`<span class="tag warn">Prenotato</span>` : s.start <= t ? html`<span class="tag">Passato</span>` : html`<span class="tag open">Libero</span>`}</td>
      <td style="text-align:right">${s.taken ? '' : html`<form method="post" action="/admin/slots/${s.id}/delete" data-confirm="Eliminare questo turno?"><button class="small danger">Elimina</button></form>`}</td></tr>`)}</table></div>`) : html`<p class="mute">Ancora nessun turno.</p>`}`;
  } else {
    const bs = await all(c, 'SELECT b.*, s.start FROM bookings b LEFT JOIN slots s ON s.id=b.slot_id WHERE b.experiment_id=? ORDER BY COALESCE(s.start, b.created_at)', id);
    const act = (b: any, st: string, label: string, cls = 'sec', confirm = '') => html`<button class="small ${cls}" name="status" value="${st}" ${confirm ? raw(`data-confirm="${confirm}"`) : ''}>${label}</button>`;
    body = html`${bs.length ? html`<div class="tablewrap"><table class="stack"><tr><th>Codice</th><th>Turno</th><th>Stato</th><th>Azioni</th></tr>${await Promise.all(bs.map(async b => html`<tr>
      <td><span class="idcode sm">${await expId(c.env, id, b.participant_id)}</span></td><td data-l="Turno">${b.start ? fmtSlot(b.start) : '—'}</td>
      <td><span class="tag ${b.status === 'done' ? 'open' : b.status === 'noshow' || b.status === 'cancelled' ? 'closed' : ''}">${bLabel[b.status]}</span></td>
      <td>${b.status === 'cancelled' ? '' : html`<form method="post" action="/admin/bookings/${b.id}/status" class="actions">${b.status === 'booked' ? html`${act(b, 'done', 'Segna completato', '')}${act(b, 'noshow', 'Segna assente')}` : act(b, 'booked', 'Riporta a prenotato')}
        ${act(b, 'cancelled', 'Annulla prenotazione', 'danger', 'Annullare questa prenotazione? Il turno torna libero.')}</form>`}</td></tr>`))}</table></div>`
      : html`<div class="card"><p class="mute">Ancora nessuna prenotazione.</p></div>`}
    <p class="hint">Il codice è diverso in ogni esperimento: il partecipante lo comunica all'arrivo, senza dire il nome. <a href="${base}/export.csv">Scarica i dati (CSV)</a></p>`;
  }
  return ap(c, e.title, html`<a class="backlink" href="/admin/experiments">← Esperimenti</a><h1>${e.title}</h1>
  <ul class="facts"><li>${statusTag(e)}</li><li><b>${e.mode === 'online' ? 'Online' : 'In presenza'}</b></li><li>Durata: <b>${e.duration_min} min</b></li>${e.mode === 'in_person' && e.location ? html`<li>Dove: <b>${e.location}</b> · <a href="${mapsUrl(e)}" target="_blank" rel="noopener">mappa</a></li>` : ''}
    <li>Aperto a: <b>${e.scope === 'network' ? 'rete Circle U.' : uniName(e.university)}</b>, ${e.audience === 'open' ? 'tutti gli iscritti' : 'solo invitati'}</li></ul>
  <nav class="tabs" aria-label="Sezioni">${TABS.map(t => html`<a href="${base}?tab=${t[0]}" ${t[0] === tab ? raw('aria-current="page"') : ''}>${t[1]}</a>`)}</nav>${body}`, { wide: true });
});
app.post('/experiments/:id', async c => {
  const id = +c.req.param('id'), r = await readExp(c);
  if (r.error) return back(c, `/admin/experiments/${id}?tab=dettagli`, 'err', r.error);
  const v = r.v;
  await run(c, 'UPDATE experiments SET title=?,description=?,mode=?,duration_min=?,max_participants=?,location=?,online_url=?,contact=?,audience=?,map_url=?,scope=? WHERE id=?', v.title, v.description, v.mode, v.duration_min, v.max_participants, v.location, v.online_url, v.contact, v.audience, v.map_url, v.scope, id);
  if (v.image) await run(c, 'UPDATE experiments SET image=?, image_type=? WHERE id=?', v.image, v.image_type, id);
  await syncCapacity(c, id);
  return back(c, `/admin/experiments/${id}?tab=dettagli`, 'ok', 'Salvato.');
});
app.post('/experiments/:id/criteria', async c => {
  const id = +c.req.param('id'), fd = await c.req.formData();
  const req = fd.getAll('req').map(Number).filter(Boolean), sc = fd.getAll('c_score').map(String), op = fd.getAll('c_op').map(String), val = fd.getAll('c_value').map(String);
  const filter: Filter = { conds: [] };
  sc.forEach((s, i) => { const [qid, score] = s.split('|'); if (qid && score && OPS[op[i]] && val[i] !== '' && isFinite(+val[i])) filter.conds.push({ qid: +qid, score, op: op[i], value: +val[i] }); });
  await c.env.DB.batch([c.env.DB.prepare('DELETE FROM experiment_questionnaires WHERE experiment_id=?').bind(id),
    ...req.map(q => c.env.DB.prepare('INSERT INTO experiment_questionnaires(experiment_id,questionnaire_id) VALUES(?,?)').bind(id, q)),
    c.env.DB.prepare('UPDATE experiments SET filter=? WHERE id=?').bind(JSON.stringify(filter), id)]);
  return back(c, `/admin/experiments/${id}?tab=criteri`, 'ok', 'Criteri salvati.');
});
app.post('/experiments/:id/status', async c => {
  const id = +c.req.param('id'), st = (await c.req.parseBody()).status;
  if (st === 'open') { await run(c, "UPDATE experiments SET status='open', closed_reason=NULL WHERE id=?", id); await syncCapacity(c, id); }
  else if (st === 'closed') await run(c, "UPDATE experiments SET status='closed', closed_reason='manual' WHERE id=?", id);
  return back(c, `/admin/experiments/${id}`, 'ok', 'Stato aggiornato.');
});
app.post('/experiments/:id/delete', async c => {
  const id = +c.req.param('id');
  if (await activeBookings(c, id)) return back(c, `/admin/experiments/${id}`, 'err', 'Ci sono prenotazioni: non si può eliminare.');
  await c.env.DB.batch(['bookings', 'slots', 'invitations', 'experiment_questionnaires'].map(t => c.env.DB.prepare(`DELETE FROM ${t} WHERE experiment_id=?`).bind(id)).concat([c.env.DB.prepare('DELETE FROM experiments WHERE id=?').bind(id)]));
  return back(c, '/admin/experiments', 'ok', 'Esperimento eliminato.');
});
app.post('/experiments/:id/slots', async c => {
  const id = +c.req.param('id'), f = await c.req.parseBody(), e = await one(c, 'SELECT duration_min FROM experiments WHERE id=?', id);
  const toMin = (t: string) => +t.slice(0, 2) * 60 + +t.slice(3, 5), hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  if (!e || !/^\d{4}-\d\d-\d\d$/.test(f.date as string) || !/^\d\d:\d\d$/.test(f.from as string) || !/^\d\d:\d\d$/.test(f.to as string)) return back(c, `/admin/experiments/${id}?tab=orari`, 'err', 'Giorno o orari non validi.');
  const gap = Math.max(0, parseInt(f.gap as string) || 0), end = toMin(f.to as string), st: any[] = [];
  for (let t = toMin(f.from as string); t + e.duration_min <= end; t += e.duration_min + gap)
    st.push(c.env.DB.prepare('INSERT OR IGNORE INTO slots(experiment_id,start,end) VALUES(?,?,?)').bind(id, `${f.date}T${hhmm(t)}`, `${f.date}T${hhmm(t + e.duration_min)}`));
  if (!st.length) return back(c, `/admin/experiments/${id}?tab=orari`, 'err', 'La fascia è più corta della durata dell\'esperimento.');
  await c.env.DB.batch(st);
  return back(c, `/admin/experiments/${id}?tab=orari`, 'ok', `${st.length} turni aggiunti.`);
});
app.post('/slots/:id/delete', async c => {
  const s = await one(c, 'SELECT * FROM slots WHERE id=?', +c.req.param('id'));
  if (!s) return c.redirect('/admin/experiments');
  if (await one(c, "SELECT 1 FROM bookings WHERE slot_id=? AND status!='cancelled'", s.id)) return back(c, `/admin/experiments/${s.experiment_id}?tab=orari`, 'err', 'Turno già prenotato.');
  await run(c, 'DELETE FROM slots WHERE id=?', s.id);
  return back(c, `/admin/experiments/${s.experiment_id}?tab=orari`, 'ok', 'Turno eliminato.');
});
app.post('/experiments/:id/invite', async c => {
  const id = +c.req.param('id'), f = await c.req.parseBody(), e = await one(c, 'SELECT * FROM experiments WHERE id=?', id);
  if (!e || e.status !== 'open') return back(c, `/admin/experiments/${id}?tab=criteri`, 'err', 'Apri prima l\'esperimento.');
  const mt = await matching(c, e);
  const skip = new Set((await all(c, "SELECT participant_id p FROM invitations WHERE experiment_id=?1 UNION SELECT participant_id FROM bookings WHERE experiment_id=?1 AND status!='cancelled'", id)).map(r => r.p));
  let pool = [...mt.eligible, ...(f.include_missing ? mt.potential : [])].filter(p => p.email_verified && p.notify && !skip.has(p.id)).map(p => p.id as number);
  for (let i = pool.length - 1; i > 0; i--) { const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const n = parseInt(f.n as string); if (n > 0) pool = pool.slice(0, n);
  if (!pool.length) return back(c, `/admin/experiments/${id}?tab=criteri`, 'err', 'Nessun nuovo partecipante da invitare.');
  const t = now();
  for (let i = 0; i < pool.length; i += 80) await c.env.DB.batch(pool.slice(i, i + 80).map(p => c.env.DB.prepare('INSERT OR IGNORE INTO invitations(experiment_id,participant_id,created_at) VALUES(?,?,?)').bind(id, p, t)));
  await mailMany(c, pool, 'SperimentiAmo – c\'è un nuovo esperimento per te', `Ciao,\n\nc'è un nuovo esperimento a cui puoi partecipare. Accedi con il tuo codice personale per vedere i dettagli e prenotarti:\n${origin(c)}/experiments\n\nI posti possono essere limitati.`);
  return back(c, `/admin/experiments/${id}?tab=criteri`, 'ok', `${pool.length} inviti messi in coda.`);
});
app.post('/bookings/:id/status', async c => {
  const b = await one(c, 'SELECT * FROM bookings WHERE id=?', +c.req.param('id')), st = String((await c.req.parseBody()).status);
  if (!b || !['booked', 'done', 'noshow', 'cancelled'].includes(st)) return c.redirect('/admin/experiments');
  await run(c, 'UPDATE bookings SET status=? WHERE id=?', st, b.id);
  await syncCapacity(c, b.experiment_id);
  return back(c, `/admin/experiments/${b.experiment_id}?tab=partecipanti`, 'ok', 'Aggiornato.');
});
app.get('/experiments/:id/export.csv', async c => {
  const id = +c.req.param('id'), e = await one(c, 'SELECT * FROM experiments WHERE id=?', id);
  if (!e) return c.notFound();
  const m = await expMeta(c, e), qids = [...new Set([...m.required, ...m.filter.conds.map(x => x.qid)])];
  const defs = qids.length ? await all(c, `SELECT q.id, v.definition FROM questionnaires q JOIN questionnaire_versions v ON v.questionnaire_id=q.id AND v.version=q.version WHERE q.id IN (${qids.map(() => '?').join(',')})`, ...qids) : [];
  const bs = await all(c, "SELECT b.*, s.start FROM bookings b LEFT JOIN slots s ON s.id=b.slot_id WHERE b.experiment_id=? AND b.status!='cancelled' ORDER BY b.id", id);
  const resp = new Map<string, any>();
  if (qids.length && bs.length) for (const r of await all(c, `SELECT r.* FROM responses r JOIN (SELECT MAX(id) m FROM responses WHERE questionnaire_id IN (${qids.map(() => '?').join(',')})
      AND participant_id IN (SELECT participant_id FROM bookings WHERE experiment_id=? AND status!='cancelled') GROUP BY participant_id, questionnaire_id) x ON r.id=x.m`, ...qids, id)) resp.set(`${r.participant_id}:${r.questionnaire_id}`, r);
  const head = ['id', 'stato', 'turno'], cols: ((b: any) => any)[] = [];
  for (const d of defs) {
    const def = JSON.parse(d.definition) as Definition, get = (b: any) => resp.get(`${b.participant_id}:${d.id}`);
    head.push(`${def.slug}_data`, `${def.slug}_versione`); cols.push(b => get(b) ? new Date(get(b).created_at * 1000).toISOString().slice(0, 10) : '', b => get(b)?.version);
    for (const s of def.scores) { head.push(`${def.slug}_${s.name}`); cols.push(b => get(b) ? JSON.parse(get(b).scores)[s.name] : ''); }
    for (const it of itemsOf(def)) { head.push(`${def.slug}_i${it.id}`); cols.push(b => get(b) ? JSON.parse(get(b).answers)[it.id] : ''); }
  }
  const lines = [head.map(csvCell).join(',')];
  for (const b of bs) lines.push([await expId(c.env, id, b.participant_id), b.status, b.start || '', ...cols.map(f => f(b))].map(csvCell).join(','));
  return new Response('\ufeff' + lines.join('\r\n') + '\r\n', { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="esperimento-${id}.csv"` } });
});

// ---------- questionnaires ----------
const FORMAT_HELP = `---
slug: esempio
title: Questionario di esempio
description: Breve descrizione (facoltativa)
---
Istruzioni mostrate in cima al questionario.

@scale freq
0 = Mai
1 = Qualche volta
2 = Spesso

@section Prima parte
1. [freq] Domanda su scala
2. [freq reverse] Domanda con punteggio invertito
3. [number 0-24] Quante ore dormi?
4. [time] A che ora vai a letto?
5. [choice] Scelta singola
   - 0 = No
   - 1 = Sì
6. [multi optional] Scelta multipla, facoltativa
   - a = Opzione A
   - b = Opzione B
7. [text optional] Risposta libera

@score totale = sum(1-3, 5)
@score media = mean(1, 2)`;
// For the PSQI, "@scorer psqi" computes the seven components and the global score.
app.get('/questionnaires', async c => {
  const qs = await all(c, 'SELECT q.*, (SELECT COUNT(*) FROM responses r WHERE r.questionnaire_id=q.id) n FROM questionnaires q ORDER BY q.title');
  return ap(c, 'Questionari', html`<h1>Questionari</h1>
  <div class="tablewrap"><table><tr><th>Titolo</th><th>Versione</th><th>Stato</th><th>Compilazioni</th></tr>${qs.map(q => html`<tr><td><a href="/admin/questionnaires/${q.id}">${q.title}</a></td><td>${q.version}</td>
    <td>${q.active ? html`<span class="tag open">Attivo</span>` : html`<span class="tag">Non attivo</span>`}</td><td>${q.n}</td></tr>`)}</table></div>
  <form method="post" action="/admin/questionnaires" enctype="multipart/form-data" class="card"><h2>Nuovo questionario</h2>
    <label>Carica un file .md</label><input type="file" name="file" accept=".md,.txt,text/markdown,text/plain">
    <label>oppure incolla il testo</label><textarea name="source" class="code" style="min-height:10rem"></textarea>
    <button>Carica</button><p class="mute">Viene creato come non attivo: controlla l'anteprima e poi attivalo.</p></form>
  <details class="card"><summary>Formato del file</summary><pre>${FORMAT_HELP}</pre>
    <p class="mute">Gli intervalli nei punteggi (es. 1-3) seguono l'ordine degli item nel file. "reverse" inverte il valore sulla scala.</p></details>`);
});
async function srcOf(c: Ctx) { const f = await c.req.parseBody(); const file = f.file as any; return (file && typeof file === 'object' && file.size > 0 ? await file.text() : String(f.source || '')).slice(0, 200000); }
app.post('/questionnaires', async c => {
  let def: Definition; const src = await srcOf(c);
  try { def = parseQuestionnaire(src); } catch (e) { if (e instanceof ParseError) return back(c, '/admin/questionnaires', 'err', e.message); throw e; }
  if (await one(c, 'SELECT 1 FROM questionnaires WHERE slug=?', def.slug)) return back(c, '/admin/questionnaires', 'err', `Esiste già un questionario con slug "${def.slug}": modificalo dalla sua pagina.`);
  const r = await run(c, 'INSERT INTO questionnaires(slug,title,created_at) VALUES(?,?,?)', def.slug, def.title, now());
  await run(c, 'INSERT INTO questionnaire_versions(questionnaire_id,version,definition,source,created_at) VALUES(?,1,?,?,?)', r.meta.last_row_id, JSON.stringify(def), src, now());
  return back(c, `/admin/questionnaires/${r.meta.last_row_id}`, 'ok', 'Questionario caricato. Controlla l\'anteprima e attivalo.');
});
app.get('/questionnaires/:id', async c => {
  const q = await one(c, 'SELECT q.*, v.definition, v.source FROM questionnaires q JOIN questionnaire_versions v ON v.questionnaire_id=q.id AND v.version=q.version WHERE q.id=?', +c.req.param('id'));
  if (!q) return c.redirect('/admin/questionnaires');
  const def = JSON.parse(q.definition) as Definition, base = `/admin/questionnaires/${q.id}`;
  return ap(c, q.title, html`<a class="backlink" href="/admin/questionnaires">← Questionari</a><h1>${q.title}</h1>
  <div class="card"><p>${q.active ? html`<span class="tag open">Attivo</span>` : html`<span class="tag">Non attivo</span>`} Versione ${q.version} · slug <code>${q.slug}</code> · creato il ${fmtDate(q.created_at)}</p>
    <p>Punteggi: ${def.scores.length ? def.scores.map(s => html`<span class="tag">${s.name}${s.fn === 'builtin' ? '' : ` = ${s.fn}(${s.items.length} item)`}</span>`) : html`<span class="mute">nessuno</span>`}</p>
    <form method="post" action="${base}/active"><button class="${q.active ? 'sec' : ''}">${q.active ? 'Disattiva' : 'Attiva (visibile ai partecipanti)'}</button></form></div>
  <h2>Anteprima</h2>${questionnaireForm(def, null)}
  <h2>Modifica</h2><form method="post" action="${base}" class="card"><p class="mute">Salvando si crea una nuova versione. Le risposte già date restano legate alla versione con cui sono state compilate.</p>
    <textarea name="source" class="code">${q.source}</textarea><button>Salva nuova versione</button></form>`);
});
app.post('/questionnaires/:id', async c => {
  const id = +c.req.param('id'), q = await one(c, 'SELECT * FROM questionnaires WHERE id=?', id); let def: Definition; const src = await srcOf(c);
  if (!q) return c.redirect('/admin/questionnaires');
  try { def = parseQuestionnaire(src); } catch (e) { if (e instanceof ParseError) return back(c, `/admin/questionnaires/${id}`, 'err', e.message); throw e; }
  if (def.slug !== q.slug) return back(c, `/admin/questionnaires/${id}`, 'err', `Lo slug non può cambiare (deve restare "${q.slug}").`);
  await c.env.DB.batch([c.env.DB.prepare('INSERT INTO questionnaire_versions(questionnaire_id,version,definition,source,created_at) VALUES(?,?,?,?,?)').bind(id, q.version + 1, JSON.stringify(def), src, now()),
    c.env.DB.prepare('UPDATE questionnaires SET version=version+1, title=? WHERE id=?').bind(def.title, id)]);
  return back(c, `/admin/questionnaires/${id}`, 'ok', `Salvata la versione ${q.version + 1}.`);
});
app.post('/questionnaires/:id/active', async c => { const id = +c.req.param('id'); await run(c, 'UPDATE questionnaires SET active=1-active WHERE id=?', id); return back(c, `/admin/questionnaires/${id}`, 'ok', 'Stato aggiornato.'); });

// ---------- broadcast ----------
app.get('/broadcast', async c => {
  const es = await all(c, 'SELECT id,title FROM experiments ORDER BY id DESC');
  return ap(c, 'Email', html`<h1>Email a più partecipanti</h1><form method="post" action="/admin/broadcast" class="card">
    <label>Destinatari</label><select name="target"><option value="all">Tutti gli iscritti</option><option value="in_person">Solo chi è disponibile in presenza</option>
      ${es.map(e => html`<option value="exp:${e.id}">Prenotati a: ${e.title}</option>`)}</select>
    <label>Oggetto</label><input type="text" name="subject" required maxlength="150">
    <label>Testo</label><textarea name="body" required maxlength="5000"></textarea>
    <p class="mute">Le email passano da caselle esterne (es. Gmail): non scrivere nulla che riveli risultati dei questionari o i criteri con cui una persona è stata scelta. Chi ha disattivato gli inviti riceve solo i messaggi sugli esperimenti a cui è prenotato.</p>
    <button data-confirm="Inviare questa email a tutti i destinatari scelti?">Invia</button></form>`);
});
app.post('/broadcast', async c => {
  const f = await c.req.parseBody(), t = String(f.target), subject = String(f.subject || '').trim().slice(0, 150), body = String(f.body || '').trim().slice(0, 5000);
  if (!subject || !body) return back(c, '/admin/broadcast', 'err', 'Oggetto e testo sono obbligatori.');
  const rows = t.startsWith('exp:') ? await all(c, "SELECT DISTINCT participant_id id FROM bookings WHERE experiment_id=? AND status='booked'", +t.slice(4))
    : await all(c, `SELECT id FROM participants WHERE status='active' AND email_verified=1 AND notify=1 ${t === 'in_person' ? 'AND in_person=1' : ''}`);
  await mailMany(c, rows.map(r => r.id), subject, body);
  return back(c, '/admin/broadcast', 'ok', `${rows.length} email messe in coda.`);
});

export default app;
