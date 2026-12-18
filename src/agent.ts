// API used only by the mail agent on the University machine. The agent always calls out; nothing calls in.
import { Hono } from 'hono';
import { Ctx, Env, all, one, run, now, safeEqual, resetMail } from './lib';

const app = new Hono<{ Bindings: Env; Variables: any }>();
app.use('*', async (c, next) => {
  const h = c.req.header('Authorization') || '';
  if (!c.env.AGENT_TOKEN || !h.startsWith('Bearer ') || !(await safeEqual(h.slice(7), c.env.AGENT_TOKEN))) return c.json({ error: 'unauthorized' }, 401);
  await next();
});
const LEASE = 300, MAX_ATTEMPTS = 30;

app.get('/jobs', async c => {
  const t = now();
  await run(c as Ctx, "INSERT OR REPLACE INTO settings(key,value) VALUES('agent_last_seen',?)", String(t));
  await run(c as Ctx, "UPDATE mail_jobs SET status='failed', done_at=? WHERE status='leased' AND lease_until<? AND attempts>=?", t, t, MAX_ATTEMPTS);
  const jobs = await all(c as Ctx, "SELECT id,kind,participant_id,payload FROM mail_jobs WHERE status='pending' OR (status='leased' AND lease_until<?) ORDER BY id LIMIT 25", t);
  if (jobs.length) await run(c as Ctx, `UPDATE mail_jobs SET status='leased', lease_until=?, attempts=attempts+1 WHERE id IN (${jobs.map(j => j.id).join(',')})`, t + LEASE);
  return c.json({ jobs: jobs.map(j => ({ id: j.id, kind: j.kind, pid: j.participant_id, ...JSON.parse(j.payload) })) });
});

/** Encrypted addresses, so the agent can rebuild its address list if it is ever lost. Useless without the private key. */
app.get('/blobs', async c => c.json({ rows: await all(c as Ctx, "SELECT id pid, email_blob blob FROM participants WHERE status='active' AND id>? ORDER BY id LIMIT 500", +(c.req.query('after') || 0)) }));

/** A recovery request arrives as an encrypted email only; the agent tells us which participant it belongs to. */
app.post('/recover', async c => {
  const { job_id, pid } = await c.req.json();
  const j = await one(c as Ctx, "SELECT * FROM mail_jobs WHERE id=? AND kind='recover' AND status='leased'", job_id);
  const p = j && await one(c as Ctx, "SELECT id FROM participants WHERE id=? AND status='active'", pid);
  if (!p) return c.json({ error: 'not found' }, 404);
  const payload = JSON.parse(j.payload);
  const m = await resetMail({ env: { ...c.env, PUBLIC_URL: payload.origin } } as any as Ctx, p.id);
  await run(c as Ctx, 'UPDATE mail_jobs SET payload=? WHERE id=?', JSON.stringify({ ...payload, token_hash: m.token_hash }), job_id);
  return c.json({ subject: m.subject, body: m.body });
});

app.post('/ack', async c => {
  const { id, result } = await c.req.json();
  const j = await one(c as Ctx, 'SELECT * FROM mail_jobs WHERE id=?', id);
  if (!j) return c.json({ ok: true });
  if (j.status !== 'done') {
    const st = result?.status, payload = JSON.parse(j.payload);
    // The same email is already registered: the new account is switched off and the person is told to recover the old one.
    if (j.kind === 'register' && st === 'duplicate') {
      await run(c as Ctx, "UPDATE participants SET status='duplicate' WHERE id=?", j.participant_id);
      await run(c as Ctx, 'DELETE FROM sessions WHERE participant_id=?', j.participant_id);
    }
    if (j.kind === 'change_email' && st === 'duplicate') await run(c as Ctx, 'UPDATE participants SET email_verified=1 WHERE id=?', j.participant_id);
    // Reset links last 2 hours counted from when the email really left, not from when it was queued.
    if (st === 'sent' && payload.token_hash) await run(c as Ctx, "UPDATE tokens SET expires_at=? WHERE token_hash=? AND kind='reset'", now() + 7200, payload.token_hash);
    // Keep no email content or encrypted address in the queue once handled.
    await run(c as Ctx, "UPDATE mail_jobs SET status='done', done_at=?, result=?, payload='{}' WHERE id=?", now(), JSON.stringify(result || {}).slice(0, 500), id);
  }
  return c.json({ ok: true });
});
export default app;
