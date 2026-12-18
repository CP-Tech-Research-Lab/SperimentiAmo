import { Hono } from 'hono';
import type { Env } from './lib';
import participant from './participant';
import admin from './admin';
import agent from './agent';
import calendar from './calendar';
import { html } from 'hono/html';
import { page } from './ui';

const app = new Hono<{ Bindings: Env }>();

app.use('*', async (c, next) => {
  // CSRF: every form post must come from this site. The agent API uses a bearer token instead of cookies.
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && !c.req.path.startsWith('/agent/')) {
    const o = c.req.header('Origin') || '', site = c.req.header('Sec-Fetch-Site');
    let sameHost = false;
    try { sameHost = !!o && (o === c.env.PUBLIC_URL || new URL(o).host === new URL(c.req.url).host); } catch { /* missing or "null" origin */ }
    if (!sameHost && site !== 'same-origin') return page(c as any, 'Richiesta non valida', html`<div class="card"><h1>Richiesta non valida</h1><p>Ricarica la pagina e riprova.</p></div>`, { status: 403 });
  }
  await next();
  c.header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://tile.openstreetmap.org; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  c.header('Referrer-Policy', 'same-origin');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Strict-Transport-Security', 'max-age=31536000');
  if (!c.req.path.startsWith('/img/')) c.header('Cache-Control', 'no-store');
});
app.onError((e, c) => { console.error(e.message); return page(c as any, 'Errore', html`<div class="card"><h1>Qualcosa non ha funzionato</h1><p>Riprova tra poco. Se il problema continua, contatta chi gestisce il sito.</p><a class="btn" href="/">Torna all'inizio</a></div>`, { status: 500 }); });
app.notFound(c => page(c as any, 'Pagina non trovata', html`<div class="card"><h1>Pagina non trovata</h1><a class="btn" href="/">Torna all'inizio</a></div>`, { status: 404 }));

app.route('/agent', agent);
app.route('/cal', calendar);
app.route('/admin', admin);
app.route('/', participant);

export default app;
