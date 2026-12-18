// Entry point: a normal Node HTTPS server. Configuration comes from a secrets file outside the code folder.
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createServer as createHttps } from 'node:https';
import { readFileSync, existsSync, mkdirSync, readdirSync, unlinkSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import app from './index';
import { openDb } from './db';

const DATA = process.env.SPERIMENTIAMO_DATA || join(homedir(), 'sperimentiamo-data');
const cfg: Record<string, string> = {};
for (const line of readFileSync(join(DATA, 'secrets.env'), 'utf8').split('\n')) { const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/); if (m) cfg[m[1]] = m[2].trim(); }
for (const k of ['PEPPER', 'AGENT_TOKEN', 'ADMIN_PASSWORD', 'EMAIL_PUBLIC_KEY']) if (!cfg[k]) { console.error(`Missing ${k} in ${join(DATA, 'secrets.env')}`); process.exit(1); }

const db = openDb(join(DATA, 'sperimentiamo.db'), join(import.meta.dirname, '..', 'schema.sql'));
const env = { DB: db, PEPPER: cfg.PEPPER, AGENT_TOKEN: cfg.AGENT_TOKEN, ADMIN_PASSWORD: cfg.ADMIN_PASSWORD, EMAIL_PUBLIC_KEY: cfg.EMAIL_PUBLIC_KEY, PUBLIC_URL: cfg.PUBLIC_URL || '',
  SIGNUP_MAX_PER_HOUR: cfg.SIGNUP_MAX_PER_HOUR, SIGNUP_MIN_SECONDS: cfg.SIGNUP_MIN_SECONDS, HOME_UNIVERSITY: cfg.HOME_UNIVERSITY };

const root = new Hono();
root.use('/*', serveStatic({ root: './public' }));
// The visitor's address is used only for in-memory rate limits. Behind a reverse proxy set TRUST_PROXY=1.
// The forwarded address is believed only when the connection itself comes from this machine (a local proxy or tunnel).
const ipOf = (c: any) => { const peer = c.env?.incoming?.socket?.remoteAddress || '';
  return (cfg.TRUST_PROXY === '1' && /^(::1|(::ffff:)?127\.)/.test(peer) && c.req.header('x-forwarded-for')?.split(',')[0].trim()) || peer; };
root.all('*', c => app.fetch(c.req.raw, { ...env, IP: ipOf(c) }));

const port = +(cfg.PORT || 8443), hostname = cfg.HOST || '0.0.0.0';
const cert = join(DATA, 'tls-cert.pem'), key = join(DATA, 'tls-key.pem');
const tls = existsSync(cert) && existsSync(key);
const server = serve({ fetch: root.fetch, port, hostname, ...(tls ? { createServer: createHttps, serverOptions: { cert: readFileSync(cert), key: readFileSync(key) } } : {}) },
  () => console.log(`SperimentiAmo listening on ${tls ? 'https' : 'http'}://${hostname}:${port}`));

// Daily copy of the database. It never contains readable addresses or the private key.
const BACKUPS = cfg.BACKUP_DIR || join(DATA, 'backups'), KEEP = +(cfg.BACKUP_KEEP || 14);
function backup() {
  mkdirSync(BACKUPS, { recursive: true, mode: 0o700 });
  const file = join(BACKUPS, `sperimentiamo-${new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Rome' })}.db`);
  if (!existsSync(file)) { db.backupTo(file); chmodSync(file, 0o600); console.log(`backup written: ${file}`); }
  const old = readdirSync(BACKUPS).filter(f => /^sperimentiamo-\d{4}-\d\d-\d\d\.db$/.test(f)).sort().slice(0, -KEEP);
  for (const f of old) unlinkSync(join(BACKUPS, f));
}
// Accounts whose email was never confirmed and that were never used are removed after 14 days (this is where fake sign-ups end up).
const STALE = "email_verified=0 AND created_at<?1 AND NOT EXISTS(SELECT 1 FROM responses r WHERE r.participant_id=participants.id) AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.participant_id=participants.id)";
async function housekeeping() {
  const t = Math.floor(Date.now() / 1000), cut = t - 14 * 86400, stale = `SELECT id FROM participants WHERE ${STALE}`;
  await db.batch([db.prepare('DELETE FROM sessions WHERE expires_at<?').bind(t), db.prepare('DELETE FROM tokens WHERE expires_at<?').bind(t),
    db.prepare("DELETE FROM mail_jobs WHERE status IN ('done','failed') AND done_at<?").bind(t - 30 * 86400), db.prepare('DELETE FROM login_attempts WHERE window_start<?').bind(t - 86400),
    db.prepare(`DELETE FROM mail_jobs WHERE status IN ('pending','leased') AND participant_id IN (${stale})`).bind(cut),
    db.prepare(`INSERT INTO mail_jobs(kind,participant_id,payload,created_at) SELECT 'delete', id, '{}', ?2 FROM participants WHERE ${STALE}`).bind(cut, t),
    ...['sessions', 'tokens', 'invitations'].map(tb => db.prepare(`DELETE FROM ${tb} WHERE participant_id IN (${stale})`).bind(cut)),
    db.prepare(`DELETE FROM participants WHERE ${STALE}`).bind(cut)]);
  backup();
}
const tick = () => housekeeping().catch(e => console.error('housekeeping failed:', e.message));
tick(); setInterval(tick, 3600_000).unref();
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { server.close(() => { db.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); });
