// SQLite database (built into Node). Exposes the small prepare/bind/first/all/run/batch interface the app uses.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';

export type Stmt = { sql: string; args: any[]; bind: (...a: any[]) => Stmt; first: <T = any>() => Promise<T | null>;
  all: <T = any>() => Promise<{ results: T[] }>; run: () => Promise<{ meta: { last_row_id: number; changes: number } }> };
export type Db = { prepare: (sql: string) => Stmt; batch: (stmts: Stmt[]) => Promise<void>; backupTo: (file: string) => void; close: () => void };

const fix = (a: any[]) => a.map(v => (v instanceof ArrayBuffer ? new Uint8Array(v) : v === undefined ? null : typeof v === 'boolean' ? +v : v));

export function openDb(file: string, schemaFile: string): Db {
  const d = new DatabaseSync(file);
  d.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;');
  d.exec(readFileSync(schemaFile, 'utf8'));
  // Columns added after the first version: applied to databases created before them.
  const MIGRATIONS: [string, string, string][] = [
    ['participants', 'university', "TEXT NOT NULL DEFAULT 'pisa'"], ['participants', 'demo', 'INTEGER NOT NULL DEFAULT 0'],
    ['experiments', 'university', "TEXT NOT NULL DEFAULT 'pisa'"], ['experiments', 'scope', "TEXT NOT NULL DEFAULT 'local'"],
    ['experiments', 'map_url', "TEXT NOT NULL DEFAULT ''"], ['experiments', 'demo', 'INTEGER NOT NULL DEFAULT 0'],
  ];
  for (const [table, col, ddl] of MIGRATIONS)
    if (!(d.prepare(`SELECT 1 FROM pragma_table_info('${table}') WHERE name=?`).get(col))) d.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
  const mk = (sql: string, args: any[] = []): Stmt => ({
    sql, args, bind: (...a) => mk(sql, fix(a)),
    first: async () => (d.prepare(sql).get(...args) as any) ?? null,
    all: async () => ({ results: d.prepare(sql).all(...args) as any[] }),
    run: async () => { const r = d.prepare(sql).run(...args); return { meta: { last_row_id: Number(r.lastInsertRowid), changes: Number(r.changes) } }; },
  });
  return {
    prepare: sql => mk(sql),
    /** All statements succeed together or none is applied. */
    batch: async stmts => { d.exec('BEGIN IMMEDIATE'); try { for (const s of stmts) d.prepare(s.sql).run(...s.args); d.exec('COMMIT'); } catch (e) { d.exec('ROLLBACK'); throw e; } },
    /** Consistent copy of the whole database into a new file, safe while the app is running. */
    backupTo: file => d.exec(`VACUUM INTO '${file.replace(/'/g, "''")}'`),
    close: () => d.close(),
  };
}
