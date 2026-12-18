import { Hono } from 'hono';
import { html, raw } from 'hono/html';
import { page, nl2br, questionnaireForm, ICON } from './ui';
import { Ctx, Env, all, one, run, now, nowRome, fmtSlot, fmtDay, fmtDate, normalizeCode, validCode, codeHash, validBlob, hashPassword, verifyPassword,
  origin, rateLimit, ipLimit, formToken, formTokenOk, createSession, loadSession, destroySession, enqueue, mail, verifyMail, resetMail, sha256, expId, evalFilter, latestResponses, expMeta, syncCapacity, UNIVERSITIES, uniName, validUni, mapsUrl, icsFile, googleCalUrl, CalEvent } from './lib';
import { readAnswers, computeScores, Definition } from './qparse';

const app = new Hono<{ Bindings: Env; Variables: any }>();
const P = (c: Ctx) => c.get('participant');
const back = (c: Ctx, path: string, key: 'ok' | 'err', msg: string) => c.redirect(`${path}${path.includes('?') ? '&' : '?'}${key}=${encodeURIComponent(msg)}`);

const CODE_HELP = html`<p>Creiamo un codice che tu possa ricostruire in seguito: serve a permetterci di ricollegare le tue risposte ad altri dati senza compromettere la tua privacy.</p>
<p>Inserisci le <b>iniziali di tua madre</b>, il <b>tuo giorno di nascita</b> e l'<b>anno di nascita di tuo padre</b>: se tua madre si chiamasse Maria Bianchi, il tuo giorno di nascita fosse il 1° gennaio e l'anno di nascita di tuo padre fosse il 1950, il codice sarebbe <b>MB011950</b>.</p>
<p class="mute">Puoi adottare altri criteri a tua scelta (per esempio l'anno di nascita di tua madre), a patto di appuntarti il codice. Il codice è il tuo nome utente: ti servirà per accedere.</p>`;

// ---------- public ----------
app.get('/', async c => {
  if (await loadSession(c, 'participant')) return c.redirect('/home');
  const n = await one(c, `SELECT (SELECT COUNT(*) FROM experiments WHERE status='open') e, (SELECT COUNT(*) FROM questionnaires WHERE active=1) q`);
  return page(c, 'Partecipa alla ricerca', html`
  <section class="lhero"><div class="wrap lhero-in"><div>
      <p class="eyebrow">Università di Pisa · rete Circle U.</p>
      <h1>Partecipa alla ricerca.<br>Senza dirci chi sei.</h1>
      <p class="lead">SperimentiAmo è il registro dei volontari per gli esperimenti di psicologia e neuroscienze. Scegli tu a cosa partecipare, online o in presenza.</p>
      <div class="actions"><a class="btn big" href="/signup">Iscriviti</a><a class="btn big ghost" href="/login">Ho già un account</a></div>
      <ul class="lfacts"><li><b>${n.e}</b> esperimenti aperti</li><li><b>${UNIVERSITIES.length}</b> università</li><li><b>2 min</b> per iscriverti</li></ul></div>
    <div class="lpreview" aria-hidden="true">
      <div class="ticket demo"><div class="tdate"><span>mar</span><b>14</b><span>gen</span></div>
        <div class="tbody"><p class="tk">Il tuo prossimo appuntamento</p><p class="tt">Attenzione e memoria visiva</p><p class="tm">${ICON.clock} 10:00 · 45 min</p><p class="tm">${ICON.place} Largo Lazzarino 1</p></div>
        <div class="tstub"><span>Il tuo codice</span><b>7F3A-91BC</b></div></div>
      <div class="lmini"><div class="ring" style="--p:75"><b>3/4</b></div><div><b>Questionari compilati</b><span>Ne manca uno per sbloccare altri studi</span></div></div>
    </div></div></section>
  <section class="band"><div class="wrap"><h2 class="center">Come funziona</h2>
    <ol class="lsteps"><li><span class="n">1</span><h3>Ti iscrivi</h3><p>Un codice personale e un indirizzo email. Niente nome e cognome.</p></li>
      <li><span class="n">2</span><h3>Compili i questionari</h3><p>Quando vuoi, con i tuoi tempi. Servono a proporti gli studi adatti a te.</p></li>
      <li><span class="n">3</span><h3>Scegli gli esperimenti</h3><p>Ti avvisiamo quando c'è uno studio per te: prenoti l'orario che preferisci.</p></li></ol></div></section>
  <section class="band dark"><div class="wrap lpriv"><div><p class="eyebrow">La tua privacy</p><h2>I ricercatori vedono un codice. Mai te.</h2>
      <p>Il tuo indirizzo email viene cifrato sul tuo dispositivo prima di essere inviato: il sito lo conserva ma non può leggerlo. Le risposte ai questionari sono legate a un numero casuale.</p>
      <p>Puoi cancellare account e dati in qualsiasi momento. <a href="/privacy">Leggi l'informativa</a></p></div>
    <ol class="flow"><li><span class="fi">${ICON.mail}</span><div><b>Il tuo dispositivo</b><span>Scrivi la tua email, viene cifrata subito</span></div></li>
      <li><span class="fi">${ICON.lock}</span><div><b>Il sito</b><span>Conserva l'email cifrata e le tue risposte, separate</span></div></li>
      <li><span class="fi">${ICON.people}</span><div><b>Chi fa ricerca</b><span>Vede solo un codice, diverso per ogni esperimento: <code>7F3A-91BC</code></span></div></li></ol></div></section>
  <section class="band"><div class="wrap center"><h2>Vuoi partecipare?</h2><p class="lead mute">L'iscrizione richiede un paio di minuti.</p><a class="btn big" href="/signup">Iscriviti</a></div></section>`, { bleed: true });
});

const signupPage = async (c: Ctx, error?: string) => page(c, 'Iscrizione', html`<h1>Iscrizione</h1>
<form method="post" action="/signup" class="card" data-encrypt="${c.env.EMAIL_PUBLIC_KEY}" data-ajax>
  <input type="hidden" name="ft" value="${await formToken(c.env)}">
  <div class="hp" aria-hidden="true"><label>Sito web</label><input type="text" name="website" tabindex="-1" autocomplete="off"></div>
  <h2>Il tuo codice personale</h2>${CODE_HELP}
  <label for="su_code">Codice</label><input id="su_code" type="text" name="code" required minlength="6" maxlength="16" pattern="[A-Za-z0-9]{6,16}" autocomplete="username" autocapitalize="characters" placeholder="es. MB011950">
  <p class="hint">Da 6 a 16 lettere o numeri, senza spazi.</p>
  <label>Password (almeno 10 caratteri)</label><input type="password" name="password" required minlength="10" autocomplete="new-password">
  <label>Ripeti la password</label><input type="password" name="password2" required minlength="10" autocomplete="new-password">
  <h2>Contatto</h2>
  <label>Email</label><input type="email" data-email required autocomplete="email">
  <p class="mute">L'indirizzo viene cifrato su questo dispositivo prima dell'invio. Lo useremo solo per avvisarti di nuovi esperimenti e per il recupero dell'accesso.</p>
  <input type="hidden" name="email_blob">
  <label for="su_uni">La tua università</label><select id="su_uni" name="university">${UNIVERSITIES.map(u => html`<option value="${u.id}">${u.name}</option>`)}</select>
  <p class="hint">SperimentiAmo fa parte della rete Circle U.: vedrai gli esperimenti della tua università e quelli online aperti a tutta la rete.</p>
  <label class="inline"><input type="checkbox" name="in_person" value="1"> Sono disponibile anche per esperimenti in presenza, nella sede della mia università</label>
  <h2>Consenso</h2>
  <label class="inline"><input type="checkbox" name="adult" value="1" required> Dichiaro di avere almeno 18 anni</label>
  <label class="inline"><input type="checkbox" name="consent" value="1" required> <span>Ho letto l'<a href="/privacy" target="_blank">informativa sul trattamento dei dati</a> e acconsento al trattamento dei miei dati, comprese le risposte ai questionari che possono riguardare la salute</span></label>
  <p class="flash err formerror" role="alert"></p>
  <button>Crea account</button>
</form><script src="/crypto.js"></script>`, { error });

app.get('/signup', c => signupPage(c));
app.post('/signup', async c => {
  const f = await c.req.parseBody(), ajax = c.req.header('X-Fetch') === '1';
  const signupForm = (cc: Ctx, msg: string): any => (ajax ? cc.json({ error: msg }) : signupPage(cc, msg));
  // Automated sign-ups: hidden field only a script fills, forms sent too fast, and a cap per network address.
  if (f.website || !(await formTokenOk(c.env, f.ft as string))) return signupForm(c, 'Non è stato possibile completare l\'iscrizione. Attendi qualche secondo e riprova.');
  if (!(await ipLimit(c, 'signup', 10, 3600))) return signupForm(c, 'Troppe iscrizioni da questa rete. Riprova tra un\'ora.');
  const code = normalizeCode(f.code as string), pw = String(f.password || '');
  if (!validCode(code)) return signupForm(c, 'Il codice deve avere da 6 a 16 lettere o numeri.');
  if (pw.length < 10 || pw.length > 200) return signupForm(c, 'La password deve avere almeno 10 caratteri.');
  if (pw !== f.password2) return signupForm(c, 'Le due password non coincidono.');
  if (!f.adult || !f.consent) return signupForm(c, 'Per iscriverti servono la conferma della maggiore età e il consenso.');
  if (!validBlob(f.email_blob as string)) return signupForm(c, 'Non è stato possibile cifrare l\'email. Controlla che JavaScript sia attivo e riprova.');
  const ch = await codeHash(c.env, code);
  if (await one(c, 'SELECT 1 FROM participants WHERE code_hash=?', ch))
    return signupForm(c, 'Questo codice è già in uso. Se ti sei già iscritto/a, accedi o usa il recupero accesso. Altrimenti aggiungi una lettera alla fine del codice e annotalo.');
  // Overall cap: stops a flood from many addresses, and stops the site being used to send confirmation emails to strangers in bulk.
  if (!(await rateLimit(c, 'signup', +(c.env.SIGNUP_MAX_PER_HOUR || 60), 3600))) return signupForm(c, 'In questo momento ci sono troppe iscrizioni. Riprova tra un\'ora.');
  let pid = 0;
  for (let i = 0; i < 5 && !pid; i++) {
    const cand = 100000000000 + (crypto.getRandomValues(new Uint32Array(2)).reduce((a, b) => a * 4294967296 + b, 0) % 900000000000);
    if (!(await one(c, 'SELECT 1 FROM participants WHERE id=?', cand))) pid = cand;
  }
  await run(c, 'INSERT INTO participants(id,code_hash,pw_hash,email_blob,in_person,university,created_at) VALUES(?,?,?,?,?,?,?)', pid, ch, await hashPassword(pw), f.email_blob, f.in_person ? 1 : 0, validUni(f.university), now());
  await enqueue(c, 'register', pid, { blob: f.email_blob, ...(await verifyMail(c, pid)) });
  await createSession(c, 'participant', pid);
  const done = '/home?ok=' + encodeURIComponent('Account creato. Ti abbiamo inviato un\'email per confermare l\'indirizzo: può arrivare con qualche ritardo.');
  return ajax ? c.json({ redirect: done }) : c.redirect(done);
});

const loginForm = (c: Ctx, error?: string) => page(c, 'Accesso', html`<h1>Accedi</h1><form method="post" action="/login" class="card">
  <label>Codice personale</label><input type="text" name="code" required autocomplete="username">
  <label>Password</label><input type="password" name="password" required autocomplete="current-password">
  <button>Accedi</button> <a href="/forgot" style="margin-left:1rem">Non riesco ad accedere</a></form>`, { error });
app.get('/login', c => loginForm(c));
app.post('/login', async c => {
  const f = await c.req.parseBody();
  const ch = await codeHash(c.env, normalizeCode(f.code as string));
  if (!(await ipLimit(c, 'login', 30, 900)) || !(await rateLimit(c, 'p:' + ch))) return loginForm(c, 'Troppi tentativi. Riprova tra 15 minuti.');
  const p = await one(c, "SELECT * FROM participants WHERE code_hash=? AND status='active'", ch);
  if (!p || !(await verifyPassword(String(f.password || ''), p.pw_hash))) return loginForm(c, 'Codice o password non corretti.');
  await run(c, 'DELETE FROM login_attempts WHERE key=?', 'p:' + ch);
  await createSession(c, 'participant', p.id);
  return c.redirect('/home');
});
app.post('/logout', async c => { await destroySession(c, 'participant'); return c.redirect('/'); });

app.get('/forgot', c => page(c, 'Recupero accesso', html`<h1>Recupero accesso</h1>
<form method="post" action="/forgot" class="card"><h2>Ricordo il codice, ma non la password</h2>
  <label>Codice personale</label><input type="text" name="code" required><button>Invia il link di recupero</button></form>
<form method="post" action="/forgot" class="card" data-encrypt="${c.env.EMAIL_PUBLIC_KEY}"><h2>Non ricordo il codice</h2>
  <p class="mute">Prova prima a ricostruirlo con la regola usata all'iscrizione (iniziali di tua madre, tuo giorno di nascita, anno di nascita di tuo padre).</p>
  <label>Email usata per l'iscrizione</label><input type="email" data-email required><input type="hidden" name="email_blob"><button>Invia il link di recupero</button></form>
<script src="/crypto.js"></script>`));
app.post('/forgot', async c => {
  const f = await c.req.parseBody();
  if ((await ipLimit(c, 'forgot', 5, 3600)) && (await rateLimit(c, 'forgot', 60, 3600))) {
    if (f.code) {
      const p = await one(c, "SELECT id FROM participants WHERE code_hash=? AND status='active'", await codeHash(c.env, normalizeCode(f.code as string)));
      if (p) await enqueue(c, 'mail', p.id, await resetMail(c, p.id));
    } else if (validBlob(f.email_blob as string)) await enqueue(c, 'recover', null, { blob: f.email_blob, origin: origin(c) });
  }
  return page(c, 'Recupero accesso', html`<div class="card"><h1>Controlla la tua email</h1><p>Se l'account esiste, riceverai un messaggio con un link per reimpostare l'accesso. L'invio può richiedere da qualche minuto a qualche ora.</p><a href="/login">Torna all'accesso</a></div>`);
});

app.get('/verify', async c => {
  const t = await one(c, "SELECT * FROM tokens WHERE token_hash=? AND kind='verify' AND expires_at>?", await sha256(c.req.query('t') || ''), now());
  if (!t) return page(c, 'Link non valido', html`<div class="card"><h1>Link non valido o scaduto</h1><p>Puoi richiedere una nuova email di conferma dalla pagina Profilo.</p></div>`, { status: 400 });
  await run(c, 'UPDATE participants SET email_verified=1 WHERE id=?', t.participant_id);
  await run(c, 'DELETE FROM tokens WHERE token_hash=?', t.token_hash);
  return page(c, 'Email confermata', html`<div class="card"><h1>Email confermata</h1><p>Grazie. Da ora riceverai gli inviti ai nuovi esperimenti.</p><a class="btn" href="/home">Vai al sito</a></div>`);
});

const resetTok = async (c: Ctx, t: string) => one(c, "SELECT * FROM tokens WHERE token_hash=? AND kind='reset' AND expires_at>?", await sha256(t || ''), now());
const resetForm = (c: Ctx, t: string, error?: string) => page(c, 'Nuova password', html`<h1>Reimposta l'accesso</h1><form method="post" action="/reset" class="card">
  <input type="hidden" name="t" value="${t}">
  <label>Nuova password (almeno 10 caratteri)</label><input type="password" name="password" required minlength="10" autocomplete="new-password">
  <label>Nuovo codice personale <small>(solo se hai dimenticato quello vecchio)</small></label><input type="text" name="code" maxlength="16" pattern="[A-Za-z0-9]{6,16}">
  <button>Salva</button></form>`, { error });
const badLink = (c: Ctx) => page(c, 'Link non valido', html`<div class="card"><h1>Link non valido o scaduto</h1><a href="/forgot">Richiedi un nuovo link</a></div>`, { status: 400 });
app.get('/reset', async c => (await resetTok(c, c.req.query('t') || '')) ? resetForm(c, c.req.query('t')!) : badLink(c));
app.post('/reset', async c => {
  const f = await c.req.parseBody(), t = await resetTok(c, f.t as string);
  if (!t) return badLink(c);
  const pw = String(f.password || '');
  if (pw.length < 10 || pw.length > 200) return resetForm(c, f.t as string, 'La password deve avere almeno 10 caratteri.');
  if (f.code) {
    const code = normalizeCode(f.code as string);
    if (!validCode(code)) return resetForm(c, f.t as string, 'Il codice deve avere da 6 a 16 lettere o numeri.');
    const ch = await codeHash(c.env, code);
    if (await one(c, 'SELECT 1 FROM participants WHERE code_hash=? AND id!=?', ch, t.participant_id)) return resetForm(c, f.t as string, 'Questo codice è già in uso: aggiungi una lettera alla fine.');
    await run(c, 'UPDATE participants SET code_hash=? WHERE id=?', ch, t.participant_id);
  }
  await run(c, 'UPDATE participants SET pw_hash=? WHERE id=?', await hashPassword(pw), t.participant_id);
  await run(c, "DELETE FROM tokens WHERE participant_id=? AND kind='reset'", t.participant_id);
  await run(c, 'DELETE FROM sessions WHERE participant_id=?', t.participant_id);
  return back(c, '/login', 'ok', 'Accesso reimpostato. Ora puoi entrare con la nuova password.');
});

app.get('/privacy', async c => {
  const s = await one(c, "SELECT value FROM settings WHERE key='privacy_text'");
  return page(c, 'Informativa', html`<div class="card"><h1>Informativa sul trattamento dei dati</h1><p>${nl2br(s?.value || 'Testo dell\'informativa non ancora inserito.')}</p></div>`);
});
app.get('/img/exp/:id', async c => {
  const e = await one(c, "SELECT image, image_type FROM experiments WHERE id=? AND status!='draft'", +c.req.param('id'));
  if (!e || !e.image) return c.notFound();
  return new Response(new Uint8Array(e.image as any), { headers: { 'Content-Type': e.image_type, 'Cache-Control': 'private, max-age=300' } });
});

// ---------- logged-in area ----------
const guard = async (c: Ctx, next: any) => {
  const s = await loadSession(c, 'participant');
  const p = s && await one(c, "SELECT * FROM participants WHERE id=? AND status='active'", s.participant_id);
  if (!p) return c.redirect('/login');
  c.set('participant', p);
  await next();
};
for (const p of ['/home', '/experiments', '/experiments/*', '/bookings/*', '/questionnaires', '/questionnaires/*', '/profile', '/profile/*']) app.use(p, guard as any);
const pp = (c: Ctx, title: string, body: any, o: any = {}) => page(c, title, body, { area: 'participant', ...o });

const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'], WDAYS = ['dom', 'lun', 'mar', 'mer', 'gio', 'ven', 'sab'];
const dateBlock = (s: string) => html`<div class="tdate"><span>${WDAYS[new Date(s.slice(0, 10) + 'T12:00:00Z').getUTCDay()]}</span><b>${+s.slice(8, 10)}</b><span>${MONTHS[+s.slice(5, 7) - 1]}</span></div>`;

/** Experiments this participant can see: open ones for their university or the whole network, plus the ones they booked. */
const myExperiments = (c: Ctx, p: any) => all(c, `SELECT e.id,e.title,e.description,e.mode,e.duration_min,e.image_type,e.max_participants,e.location,
      e.university, e.scope, (SELECT COUNT(*) FROM bookings b WHERE b.experiment_id=e.id AND b.status!='cancelled') n,
      (SELECT MIN(s.start) FROM slots s WHERE s.experiment_id=e.id AND s.start>?2 AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.slot_id=s.id AND b.status!='cancelled')) next,
      (SELECT b.status FROM bookings b WHERE b.experiment_id=e.id AND b.participant_id=?1 AND b.status!='cancelled') mine
    FROM experiments e WHERE (e.status='open' AND (e.university=?3 OR e.scope='network') AND (e.audience='open' OR EXISTS(SELECT 1 FROM invitations i WHERE i.experiment_id=e.id AND i.participant_id=?1)))
      OR EXISTS(SELECT 1 FROM bookings b WHERE b.experiment_id=e.id AND b.participant_id=?1 AND b.status='booked') ORDER BY e.id DESC`, p.id, nowRome(), p.university);

const expRow = (e: any, p: any) => html`<a class="xrow" href="/experiments/${e.id}">
  ${e.image_type ? html`<img class="xicon" src="/img/exp/${e.id}" alt="">` : html`<span class="xicon ${e.mode === 'online' ? 'on' : 'in'}">${e.mode === 'online' ? ICON.online : ICON.place}</span>`}
  <span class="xmain"><b>${e.title}</b>
    <span class="xmeta">${e.mode === 'online' ? 'Online' : 'In presenza'} · ${e.duration_min} min${e.university !== p.university ? html` · ${uniName(e.university)}` : ''}</span>
    <span class="xdesc">${e.description.split('\n')[0]}</span></span>
  <span class="xside">${e.mine === 'booked' ? html`<span class="tag open">Prenotato</span>` : e.mine === 'done' ? html`<span class="tag">Completato</span>`
    : html`${e.mode === 'in_person' ? (e.next ? html`<span class="xk">Primo orario libero</span><b>${fmtSlot(e.next).replace(', ore', ' ·')}</b>` : html`<span class="xk">Nessun orario libero</span>`) : html`<span class="xk">Quando vuoi</span>`}
      ${e.max_participants ? html`<span class="xk">${Math.max(0, e.max_participants - e.n)} posti rimasti</span>` : ''}`}</span>
  <span class="chev">${ICON.chev}</span></a>`;

app.get('/home', async c => {
  const p = P(c);
  const bs = await all(c, `SELECT b.*, e.title, e.location, e.map_url, e.mode, e.duration_min, s.start FROM bookings b JOIN experiments e ON e.id=b.experiment_id LEFT JOIN slots s ON s.id=b.slot_id
    WHERE b.participant_id=? AND b.status!='cancelled' ORDER BY COALESCE(s.start,'9') , b.id`, p.id);
  const up = bs.filter(b => b.status === 'booked'), past = bs.filter(b => b.status !== 'booked').reverse();
  const appts = up.filter(b => b.start), online = up.filter(b => !b.start);
  const qs = await all(c, `SELECT q.id,q.title,(SELECT MAX(created_at) FROM responses r WHERE r.questionnaire_id=q.id AND r.participant_id=?) last FROM questionnaires q WHERE q.active=1 ORDER BY q.title`, p.id);
  const filled = qs.filter(q => q.last).length, todo = qs.find(q => !q.last);
  const avail = (await myExperiments(c, p)).filter(e => !e.mine);
  const code = async (b: any) => expId(c.env, b.experiment_id, b.participant_id);

  return pp(c, 'Home', html`<div class="pagehead"><div><h1>La tua area</h1><p class="sub">${uniName(p.university)}${p.in_person ? ' · disponibile in presenza' : ' · solo online'}</p></div>
    <a class="btn sec" href="/experiments">Tutti gli esperimenti</a></div>
  ${p.email_verified ? '' : html`<div class="notice"><b>Conferma il tuo indirizzo email.</b> Ti abbiamo inviato un link: aprilo per ricevere gli inviti ai nuovi esperimenti. Può arrivare con qualche ritardo.
    <form method="post" action="/profile/resend"><button class="small sec">Invia di nuovo il link</button></form></div>`}
  <div class="dash"><div>
    <h2 class="sec-t">Prossimo appuntamento</h2>
    ${appts.length ? await Promise.all(appts.map(async (b, i) => html`<div class="ticket ${i ? 'slim' : ''}">${dateBlock(b.start)}
        <div class="tbody"><p class="tt"><a href="/experiments/${b.experiment_id}">${b.title}</a></p>
          <p class="tm">${ICON.clock} ore ${b.start.slice(11, 16)} · ${b.duration_min} min</p>
          <p class="tm">${ICON.place} ${b.location} · <a href="${mapsUrl(b)}" target="_blank" rel="noopener">mappa</a></p>
          ${i ? '' : html`<p class="tact"><a class="btn small sec" href="/bookings/${b.id}/event.ics">${ICON.cal} Aggiungi al calendario</a><a class="btn small sec" href="/experiments/${b.experiment_id}">Dettagli o disdetta</a></p>`}</div>
        <div class="tstub"><span>Il tuo codice</span><b>${await code(b)}</b><small>Comunicalo all'arrivo</small></div></div>`))
      : html`<div class="empty">${ICON.cal}<p><b>Nessun appuntamento in programma</b></p><p class="mute">${avail.length ? 'Ci sono esperimenti a cui puoi partecipare, qui sotto.' : 'Ti avviseremo via email quando ci sarà uno studio adatto a te.'}</p></div>`}
    ${online.length ? html`<h2 class="sec-t">Da completare online</h2><div class="xlist">${await Promise.all(online.map(async b => html`<a class="xrow" href="/experiments/${b.experiment_id}"><span class="xicon on">${ICON.online}</span>
      <span class="xmain"><b>${b.title}</b><span class="xmeta">Online · ${b.duration_min} min · codice ${await code(b)}</span></span><span class="xside"><span class="tag warn">Da fare</span></span><span class="chev">${ICON.chev}</span></a>`))}</div>` : ''}
    <h2 class="sec-t">Esperimenti per te <span class="count">${avail.length}</span></h2>
    ${avail.length ? html`<div class="xlist">${avail.slice(0, 4).map(e => expRow(e, p))}</div>${avail.length > 4 ? html`<p><a href="/experiments">Vedi tutti i ${avail.length} esperimenti</a></p>` : ''}`
      : html`<div class="empty"><p class="mute">Al momento non ci sono altri esperimenti aperti per te.</p></div>`}
  </div><aside>
    <div class="panel"><h2 class="sec-t">Questionari</h2>
      <div class="ringrow"><div class="ring" style="--p:${qs.length ? Math.round((100 * filled) / qs.length) : 0}"><b>${filled}/${qs.length}</b></div>
        <p>${todo ? 'Più ne compili, più esperimenti potremo proporti.' : 'Li hai compilati tutti. Grazie!'}</p></div>
      <ul class="qlist">${qs.map(q => html`<li class="${q.last ? 'done' : ''}"><span class="qmark">${q.last ? ICON.check : ''}</span><a href="/questionnaires/${q.id}">${q.title}</a><span class="qwhen">${q.last ? fmtDate(q.last) : 'da compilare'}</span></li>`)}</ul>
      ${todo ? html`<a class="btn block" href="/questionnaires/${todo.id}">Compila il prossimo</a>` : ''}</div>
    <div class="panel"><h2 class="sec-t">Il tuo storico</h2>
      ${past.length ? html`<ol class="timeline">${await Promise.all(past.map(async b => html`<li class="${b.status}"><b><a href="/experiments/${b.experiment_id}">${b.title}</a></b>
        <span>${b.start ? fmtSlot(b.start).split(',')[0] : 'Online'} · ${b.status === 'done' ? 'completato' : 'assente'} · <span class="nw">codice ${await code(b)}</span></span></li>`))}</ol>` : html`<p class="mute">Qui troverai gli esperimenti a cui hai partecipato.</p>`}</div>
  </aside></div>`, { wide: true });
});

/** The participant's own appointment, for their own calendar. */
async function bookingEvent(c: Ctx, b: any, e: any): Promise<CalEvent> {
  const s = await one(c, 'SELECT start, end FROM slots WHERE id=?', b.slot_id);
  return { uid: 'b' + b.id, start: s.start, end: s.end, title: e.title, location: e.location, description: `Il tuo codice per questo esperimento: ${await expId(c.env, e.id, b.participant_id)}\n${origin(c)}/experiments/${e.id}` };
}
const visibleExperiment = (c: Ctx, id: number, p: any) => one(c, `SELECT e.* FROM experiments e WHERE e.id=? AND (
   EXISTS(SELECT 1 FROM bookings b WHERE b.experiment_id=e.id AND b.participant_id=?2 AND b.status!='cancelled')
   OR (e.status='open' AND (e.university=?3 OR e.scope='network') AND (e.audience='open' OR EXISTS(SELECT 1 FROM invitations i WHERE i.experiment_id=e.id AND i.participant_id=?2))))`, id, p.id, p.university);

app.get('/experiments', async c => {
  const p = P(c), m = c.req.query('m') || '', es = (await myExperiments(c, p)).filter(e => e.mine !== 'done' && e.mine !== 'noshow');
  const shown = es.filter(e => !m || e.mode === m), mine = shown.filter(e => e.mine === 'booked'), rest = shown.filter(e => e.mine !== 'booked');
  const chip = (v: string, label: string) => html`<a href="/experiments${v ? '?m=' + v : ''}" ${m === v ? raw('aria-current="true"') : ''}>${label} <span>${es.filter(e => !v || e.mode === v).length}</span></a>`;
  return pp(c, 'Esperimenti', html`<div class="pagehead"><div><h1>Esperimenti</h1><p class="sub">Quelli della tua università e quelli online aperti a tutta la rete Circle U.</p></div>
    <div class="chips">${chip('', 'Tutti')}${chip('in_person', 'In presenza')}${chip('online', 'Online')}</div></div>
  ${mine.length ? html`<h2 class="sec-t">Le tue prenotazioni</h2><div class="xlist">${mine.map(e => expRow(e, p))}</div>` : ''}
  <h2 class="sec-t">Disponibili <span class="count">${rest.length}</span></h2>
  ${rest.length ? html`<div class="xlist">${rest.map(e => expRow(e, p))}</div>`
    : html`<div class="empty"><p><b>Al momento non ci sono esperimenti aperti${m ? ' di questo tipo' : ''}.</b></p><p class="mute">Ti avviseremo via email quando ce ne sarà uno adatto a te. Nel frattempo puoi <a href="/questionnaires">compilare i questionari</a>.</p></div>`}`, { wide: true });
});

app.get('/experiments/:id', async c => {
  const p = P(c), e = await visibleExperiment(c, +c.req.param('id'), p);
  if (!e) return pp(c, 'Non trovato', html`<p>Esperimento non disponibile.</p>`, { status: 404 });
  const b = await one(c, "SELECT b.*, s.start FROM bookings b LEFT JOIN slots s ON s.id=b.slot_id WHERE b.experiment_id=? AND b.participant_id=? AND b.status!='cancelled'", e.id, p.id);
  const pid_e = await expId(c.env, e.id, p.id);
  let action;
  if (b) {
    const canCancel = b.status === 'booked' && (!b.start || b.start > nowRome());
    action = html`<div class="card"><h2>${b.status === 'done' ? 'Hai completato questo esperimento' : b.status === 'noshow' ? 'Risulti assente' : 'Sei prenotato/a'}</h2>
      ${b.start ? html`<p><b>${fmtSlot(b.start)}</b></p>${b.status === 'booked' ? html`<div class="actions" style="margin-bottom:.8rem"><a class="btn small sec" href="${googleCalUrl(await bookingEvent(c, b, e))}" target="_blank" rel="noopener">Aggiungi a Google Calendar</a>
        <a class="btn small sec" href="/bookings/${b.id}/event.ics">Scarica per altri calendari (.ics)</a></div>` : ''}` : ''}
      <p>Il tuo codice per questo esperimento: <span class="idcode">${pid_e}</span><br><span class="mute">${e.mode === 'online' ? 'Se ti viene chiesto, inseriscilo nell\'esperimento.' : 'Comunicalo allo sperimentatore quando arrivi: non serve dire il tuo nome.'}</span></p>
      ${e.mode === 'online' && e.online_url && b.status === 'booked' ? html`<a class="btn" href="${e.online_url.replaceAll('{ID}', pid_e)}" target="_blank" rel="noopener">Apri l'esperimento</a>` : ''}
      ${canCancel ? html`<form method="post" action="/bookings/${b.id}/cancel" data-confirm="Vuoi davvero annullare la prenotazione?"><button class="danger">Annulla la prenotazione</button></form>` : ''}</div>`;
  } else {
    const m = await expMeta(c, e), ev = evalFilter(m.filter, m.inPerson, p, await latestResponses(c, p.id), m.required);
    if (ev.missing.length) {
      const qs = await all(c, `SELECT id,title FROM questionnaires WHERE id IN (${ev.missing.map(() => '?').join(',')})`, ...ev.missing);
      action = html`<div class="card"><h2>Prima di partecipare</h2><p>Per questo esperimento servono questi questionari:</p><ul>${qs.map(q => html`<li><a href="/questionnaires/${q.id}?next=/experiments/${e.id}">${q.title}</a></li>`)}</ul></div>`;
    } else if (!ev.eligible) action = html`<div class="card"><h2>Non disponibile per te al momento</h2><p>Questo esperimento cerca partecipanti con caratteristiche specifiche e al momento non rientri nei criteri. Non dipende da te: ogni studio ha criteri diversi. Grazie comunque!</p></div>`;
    else if (e.mode === 'online') action = html`<form method="post" action="/experiments/${e.id}/book" class="card"><h2>Partecipa</h2><button>Partecipa</button></form>`;
    else {
      const slots = await all(c, `SELECT s.* FROM slots s WHERE s.experiment_id=? AND s.start>? AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.slot_id=s.id AND b.status!='cancelled') ORDER BY s.start`, e.id, nowRome());
      action = html`<form method="post" action="/experiments/${e.id}/book" class="card"><h2>Scegli un orario</h2>
        ${slots.length ? html`${[...new Set(slots.map(s => s.start.slice(0, 10)))].map(d => html`<p class="daygroup">${fmtDay(d)}</p><div class="pills" role="radiogroup">${slots.filter(s => s.start.startsWith(d)).map(s =>
            html`<label class="pill"><input type="radio" name="slot" value="${s.id}" required><span>${s.start.slice(11)}</span></label>`)}</div>`)}<button>Prenota</button>`
          : html`<p class="mute">Al momento non ci sono orari liberi. Lo sperimentatore potrebbe aggiungerne altri: riprova tra qualche giorno.</p>`}</form>`;
    }
  }
  return pp(c, e.title, html`<a class="backlink" href="/experiments">← Esperimenti</a><div class="card">${e.image_type ? html`<img class="cover" src="/img/exp/${e.id}" alt="">` : ''}<h1>${e.title}</h1>
    <ul class="facts"><li><b>${e.mode === 'online' ? 'Online' : 'In presenza'}</b></li><li>Durata: <b>circa ${e.duration_min} min</b></li>${e.mode === 'in_person' && e.location ? html`<li>Dove: <b>${e.location}</b> · <a href="${mapsUrl(e)}" target="_blank" rel="noopener">Apri in Google Maps</a></li>` : ''}${e.contact ? html`<li>Contatto: <b>${e.contact}</b></li>` : ''}
      <li>Proposto da: <b>${uniName(e.university)}</b>${e.scope === 'network' ? ' · aperto alla rete Circle U.' : ''}</li></ul>
    <p>${nl2br(e.description)}</p></div>${action}`);
});

app.post('/experiments/:id/book', async c => {
  const p = P(c), id = +c.req.param('id'), url = `/experiments/${id}`;
  const e = await visibleExperiment(c, id, p);
  if (!e || e.status !== 'open') return back(c, '/experiments', 'err', 'Questo esperimento non è più aperto.');
  const m = await expMeta(c, e);
  if (!evalFilter(m.filter, m.inPerson, p, await latestResponses(c, p.id), m.required).eligible) return c.redirect(url);
  let slot: any = null;
  if (e.mode === 'in_person') {
    slot = await one(c, 'SELECT * FROM slots WHERE id=? AND experiment_id=? AND start>?', +((await c.req.parseBody()).slot as string), id, nowRome());
    if (!slot) return back(c, url, 'err', 'Orario non valido.');
  }
  try { await run(c, 'INSERT INTO bookings(experiment_id,participant_id,slot_id,created_at) VALUES(?,?,?,?)', id, p.id, slot?.id ?? null, now()); }
  catch { return back(c, url, 'err', 'Questo orario è appena stato preso, oppure sei già prenotato/a. Scegline un altro.'); }
  await syncCapacity(c, id);
  await mail(c, p.id, 'SperimentiAmo – prenotazione confermata', slot
    ? `Ciao,\n\nla tua prenotazione è confermata per il giorno ${fmtSlot(slot.start)}.\nTrovi luogo, dettagli e il tuo codice nella tua area: ${origin(c)}/home\n\nSe non puoi venire, annulla la prenotazione dal sito.`
    : `Ciao,\n\nla tua partecipazione è registrata. Trovi il link all'esperimento nella tua area: ${origin(c)}/home`);
  return back(c, url, 'ok', 'Prenotazione confermata.');
});

app.get('/bookings/:id/event.ics', async c => {
  const b = await one(c, "SELECT * FROM bookings WHERE id=? AND participant_id=? AND status='booked' AND slot_id IS NOT NULL", +c.req.param('id'), P(c).id);
  if (!b) return c.notFound();
  const e = await one(c, 'SELECT * FROM experiments WHERE id=?', b.experiment_id);
  return icsFile(e.title, [await bookingEvent(c, b, e)]);
});
app.post('/bookings/:id/cancel', async c => {
  const p = P(c);
  const b = await one(c, "SELECT b.*, s.start FROM bookings b LEFT JOIN slots s ON s.id=b.slot_id WHERE b.id=? AND b.participant_id=? AND b.status='booked'", +c.req.param('id'), p.id);
  if (!b) return c.redirect('/home');
  if (b.start && b.start <= nowRome()) return back(c, `/experiments/${b.experiment_id}`, 'err', 'Non è più possibile annullare.');
  await run(c, "UPDATE bookings SET status='cancelled' WHERE id=?", b.id);
  await syncCapacity(c, b.experiment_id);
  return back(c, '/home', 'ok', 'Prenotazione annullata.');
});

// ---------- questionnaires ----------
app.get('/questionnaires', async c => {
  const p = P(c);
  const qs = await all(c, `SELECT q.id,q.title,(SELECT MAX(created_at) FROM responses r WHERE r.questionnaire_id=q.id AND r.participant_id=?) last FROM questionnaires q WHERE q.active=1 ORDER BY q.title`, p.id);
  return pp(c, 'Questionari', html`<h1>Questionari</h1><p class="mute">Puoi compilarli quando vuoi e ricompilarli se qualcosa è cambiato. Le risposte sono associate a un numero casuale, non al tuo nome.</p>
  ${qs.length ? html`<div class="tablewrap"><table>${qs.map(q => html`<tr><td>${q.title}</td><td>${q.last ? html`<span class="tag open">Compilato il ${fmtDate(q.last)}</span>` : html`<span class="tag">Da compilare</span>`}</td>
    <td style="text-align:right"><a class="btn small ${q.last ? 'sec' : ''}" href="/questionnaires/${q.id}">${q.last ? 'Ricompila' : 'Compila'}</a></td></tr>`)}</table></div>` : html`<p class="mute">Nessun questionario disponibile.</p>`}`);
});
const loadQ = async (c: Ctx, id: number) => {
  const q = await one(c, 'SELECT q.*, v.definition FROM questionnaires q JOIN questionnaire_versions v ON v.questionnaire_id=q.id AND v.version=q.version WHERE q.id=? AND q.active=1', id);
  return q && { ...q, def: JSON.parse(q.definition) as Definition };
};
const safeNext = (n: any) => (typeof n === 'string' && /^\/experiments\/\d+$/.test(n) ? n : '');
const qPage = (c: Ctx, q: any, next: string, prev = {}, errors: string[] = []) => pp(c, q.title, html`<a class="backlink" href="${next || '/questionnaires'}">← ${next ? 'Torna all\'esperimento' : 'Questionari'}</a><h1>${q.title}</h1>${q.def.description ? html`<p class="mute">${q.def.description}</p>` : ''}
  ${questionnaireForm(q.def, `/questionnaires/${q.id}${next ? '?next=' + next : ''}`, prev, errors, `${q.id}v${q.version}`)}
  <p class="mute">Se rispondere a queste domande ti crea disagio, puoi interrompere in qualsiasi momento. In caso di difficoltà rivolgiti al tuo medico o, in emergenza, al 112.</p>`,
  { wide: true, error: errors.length ? 'Controlla le domande evidenziate: mancano risposte o non sono valide.' : undefined });
app.get('/questionnaires/:id', async c => { const q = await loadQ(c, +c.req.param('id')); return q ? qPage(c, q, safeNext(c.req.query('next'))) : c.redirect('/questionnaires'); });
app.post('/questionnaires/:id', async c => {
  const q = await loadQ(c, +c.req.param('id')), next = safeNext(c.req.query('next'));
  if (!q) return c.redirect('/questionnaires');
  const fd = await c.req.formData();
  const { answers, errors } = readAnswers(q.def, n => fd.getAll(n).map(String));
  if (errors.length) { const prev: any = {}; for (const [k, v] of (fd as any).entries()) if (k.startsWith('q_')) prev[k.slice(2)] = fd.getAll(k).length > 1 ? fd.getAll(k) : v; return qPage(c, q, next, prev, errors); }
  await run(c, 'INSERT INTO responses(participant_id,questionnaire_id,version,answers,scores,created_at) VALUES(?,?,?,?,?,?)', P(c).id, q.id, q.version, JSON.stringify(answers), JSON.stringify(computeScores(q.def, answers)), now());
  return back(c, next || '/questionnaires', 'ok', 'Risposte salvate. Grazie!');
});

// ---------- profile ----------
app.get('/profile', c => { const p = P(c); return pp(c, 'Profilo', html`<h1>Profilo</h1>
  <form method="post" action="/profile/prefs" class="card"><h2>Disponibilità</h2>
    <label for="pf_uni">La tua università</label><select id="pf_uni" name="university">${UNIVERSITIES.map(u => html`<option value="${u.id}" ${u.id === p.university ? 'selected' : ''}>${u.name}</option>`)}</select>
    <label class="inline"><input type="checkbox" name="in_person" value="1" ${p.in_person ? 'checked' : ''}> Sono disponibile per esperimenti in presenza, nella sede della mia università</label>
    <label class="inline"><input type="checkbox" name="notify" value="1" ${p.notify ? 'checked' : ''}> Voglio ricevere via email gli inviti ai nuovi esperimenti</label><button>Salva</button></form>
  <form method="post" action="/profile/email" class="card" data-encrypt="${c.env.EMAIL_PUBLIC_KEY}"><h2>Email</h2>
    <p class="mute">Per la tua privacy il sito non può mostrare il tuo indirizzo. Stato: ${p.email_verified ? 'confermato' : 'in attesa di conferma'}.</p>
    <label>Nuovo indirizzo (oppure lo stesso, per ricevere di nuovo l'email di conferma)</label><input type="email" data-email required><input type="hidden" name="email_blob"><button>Aggiorna email</button></form>
  <form method="post" action="/profile/password" class="card"><h2>Password</h2>
    <label>Password attuale</label><input type="password" name="current" required autocomplete="current-password">
    <label>Nuova password (almeno 10 caratteri)</label><input type="password" name="password" required minlength="10" autocomplete="new-password"><button>Cambia password</button></form>
  <form method="post" action="/profile/delete" class="card" data-confirm="Vuoi davvero eliminare il tuo account e tutti i tuoi dati? Non si può annullare."><h2>Elimina account</h2>
    <p>Vengono eliminati definitivamente il tuo indirizzo email, le risposte ai questionari e le prenotazioni. I dati già consegnati ai ricercatori in forma pseudonimizzata non possono più essere ricondotti a te.</p>
    <label>Password, per conferma</label><input type="password" name="current" required autocomplete="current-password"><button class="danger">Elimina il mio account</button></form>
  <script src="/crypto.js"></script>`); });
app.post('/profile/resend', async c => {
  const p = P(c);
  if (!p.email_verified && (await rateLimit(c, 'resend:' + p.id, 3, 3600))) await enqueue(c, 'mail', p.id, await verifyMail(c, p.id));
  return back(c, '/home', 'ok', 'Ti abbiamo inviato di nuovo il link di conferma.');
});
app.post('/profile/prefs', async c => { const f = await c.req.parseBody(); await run(c, 'UPDATE participants SET in_person=?, notify=?, university=? WHERE id=?', f.in_person ? 1 : 0, f.notify ? 1 : 0, validUni(f.university), P(c).id); return back(c, '/profile', 'ok', 'Preferenze salvate.'); });
app.post('/profile/email', async c => {
  const f = await c.req.parseBody(), p = P(c);
  if (!validBlob(f.email_blob as string)) return back(c, '/profile', 'err', 'Non è stato possibile cifrare l\'email.');
  await run(c, 'UPDATE participants SET email_blob=?, email_verified=0 WHERE id=?', f.email_blob, p.id);
  await enqueue(c, 'change_email', p.id, { blob: f.email_blob, ...(await verifyMail(c, p.id)) });
  return back(c, '/profile', 'ok', 'Ti abbiamo inviato un\'email di conferma al nuovo indirizzo.');
});
app.post('/profile/password', async c => {
  const f = await c.req.parseBody(), p = P(c), pw = String(f.password || '');
  if (!(await verifyPassword(String(f.current || ''), p.pw_hash))) return back(c, '/profile', 'err', 'La password attuale non è corretta.');
  if (pw.length < 10 || pw.length > 200) return back(c, '/profile', 'err', 'La nuova password deve avere almeno 10 caratteri.');
  await run(c, 'UPDATE participants SET pw_hash=? WHERE id=?', await hashPassword(pw), p.id);
  return back(c, '/profile', 'ok', 'Password aggiornata.');
});
app.post('/profile/delete', async c => {
  const f = await c.req.parseBody(), p = P(c);
  if (!(await verifyPassword(String(f.current || ''), p.pw_hash))) return back(c, '/profile', 'err', 'Password non corretta.');
  const exps = await all(c, 'SELECT DISTINCT experiment_id e FROM bookings WHERE participant_id=?', p.id);
  await c.env.DB.batch(['responses', 'bookings', 'invitations', 'sessions', 'tokens'].map(t => c.env.DB.prepare(`DELETE FROM ${t} WHERE participant_id=?`).bind(p.id))
    .concat([c.env.DB.prepare("DELETE FROM mail_jobs WHERE participant_id=? AND status IN ('pending','leased')").bind(p.id), c.env.DB.prepare('DELETE FROM participants WHERE id=?').bind(p.id)]));
  for (const x of exps) await syncCapacity(c, x.e);
  await enqueue(c, 'delete', p.id, {});
  await destroySession(c, 'participant');
  return back(c, '/', 'ok', 'Account eliminato.');
});

export default app;
