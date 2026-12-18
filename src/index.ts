import { Hono } from 'hono';
import type { Env } from './lib';
import participant from './participant';
import admin from './admin';
import agent from './agent';

const app = new Hono<{ Bindings: Env }>();

app.use('*', async (c, next) => {
  // CSRF: every form post must come from this site. The agent API uses a bearer token instead of cookies.
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && !c.req.path.startsWith('/agent/')) {
    const o = c.req.header('Origin') || '', site = c.req.header('Sec-Fetch-Site');
    let sameHost = false;
    try { sameHost = o === c.env.PUBLIC_URL || new URL(o).host === new URL(c.req.url).host; } catch { /* missing or "null" origin */ }
    if (!sameHost && site !== 'same-origin') return c.text('Richiesta non valida', 403);
  }
  await next();
  c.header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  c.header('Referrer-Policy', 'same-origin');
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('Strict-Transport-Security', 'max-age=31536000');
  if (!c.req.path.startsWith('/img/')) c.header('Cache-Control', 'no-store');
});
app.onError((e, c) => { console.error(e.message); return c.text('Si è verificato un errore. Riprova tra poco.', 500); });

app.route('/agent', agent);
app.route('/admin', admin);
app.route('/', participant);

export default app;
