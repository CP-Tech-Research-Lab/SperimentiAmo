// Entry point: a normal Node HTTPS server. Configuration comes from a secrets file outside the code folder.
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { createServer as createHttps } from 'node:https';
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import app from './index';
import { openDb } from './db';

const DATA = process.env.SPERIMENTIAMO_DATA || join(homedir(), 'sperimentiamo-data');
const cfg: Record<string, string> = {};
for (const line of readFileSync(join(DATA, 'secrets.env'), 'utf8').split('\n')) { const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/); if (m) cfg[m[1]] = m[2].trim(); }
for (const k of ['PEPPER', 'AGENT_TOKEN', 'ADMIN_PASSWORD', 'EMAIL_PUBLIC_KEY']) if (!cfg[k]) { console.error(`Missing ${k} in ${join(DATA, 'secrets.env')}`); process.exit(1); }

const db = openDb(join(DATA, 'sperimentiamo.db'), join(import.meta.dirname, '..', 'schema.sql'));
const env = { DB: db, PEPPER: cfg.PEPPER, AGENT_TOKEN: cfg.AGENT_TOKEN, ADMIN_PASSWORD: cfg.ADMIN_PASSWORD, EMAIL_PUBLIC_KEY: cfg.EMAIL_PUBLIC_KEY, PUBLIC_URL: cfg.PUBLIC_URL || '' };

const root = new Hono();
root.use('/*', serveStatic({ root: './public' }));
root.all('*', c => app.fetch(c.req.raw, env));

const port = +(cfg.PORT || 8443), hostname = cfg.HOST || '0.0.0.0';
const cert = join(DATA, 'tls-cert.pem'), key = join(DATA, 'tls-key.pem');
const tls = existsSync(cert) && existsSync(key);
const server = serve({ fetch: root.fetch, port, hostname, ...(tls ? { createServer: createHttps, serverOptions: { cert: readFileSync(cert), key: readFileSync(key) } } : {}) },
  () => console.log(`SperimentiAmo listening on ${tls ? 'https' : 'http'}://${hostname}:${port}`));

// Hourly housekeeping: drop expired sessions, tokens and old queue records.
setInterval(() => { const t = Math.floor(Date.now() / 1000);
  db.batch([db.prepare('DELETE FROM sessions WHERE expires_at<?').bind(t), db.prepare('DELETE FROM tokens WHERE expires_at<?').bind(t),
    db.prepare("DELETE FROM mail_jobs WHERE status IN ('done','failed') AND done_at<?").bind(t - 30 * 86400), db.prepare('DELETE FROM login_attempts WHERE window_start<?').bind(t - 86400)]).catch(e => console.error(e.message));
}, 3600_000).unref();
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => { server.close(() => { db.close(); process.exit(0); }); setTimeout(() => process.exit(0), 3000).unref(); });
