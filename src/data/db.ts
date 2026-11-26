/**
 * Thin, synchronous wrapper around a sql.js Database.
 * The same class runs in the browser (WASM) and in Node (tests, scripts).
 */
import type { Database } from 'sql.js';

export type Row = Record<string, any>;
export type Params = any[] | Record<string, any>;

export class Db {
  raw: Database;
  constructor(raw: Database) {
    this.raw = raw;
  }

  all<T = Row>(sql: string, params: Params = []): T[] {
    const stmt = this.raw.prepare(sql);
    try {
      stmt.bind(params as any);
      const out: T[] = [];
      while (stmt.step()) out.push(stmt.getAsObject() as T);
      return out;
    } finally {
      stmt.free();
    }
  }

  get<T = Row>(sql: string, params: Params = []): T | undefined {
    return this.all<T>(sql, params)[0];
  }

  scalar<T = number>(sql: string, params: Params = []): T | null {
    const row = this.get(sql, params);
    if (!row) return null;
    const keys = Object.keys(row);
    return keys.length ? (row[keys[0]] as T) : null;
  }

  run(sql: string, params: Params = []): void {
    this.raw.run(sql, params as any);
  }

  /** Execute one or more statements without parameters. */
  exec(sql: string): void {
    this.raw.exec(sql);
  }

  lastInsertId(): number {
    return Number(this.scalar('SELECT last_insert_rowid() AS id') ?? 0);
  }

  transaction<T>(fn: () => T): T {
    this.raw.exec('BEGIN');
    try {
      const out = fn();
      this.raw.exec('COMMIT');
      return out;
    } catch (err) {
      try {
        this.raw.exec('ROLLBACK');
      } catch {
        /* ignore rollback failure */
      }
      throw err;
    }
  }

  // ---- as-of context -------------------------------------------------------
  getAsOf(): string {
    return (this.scalar<string>('SELECT as_of_date FROM app_ctx WHERE id = 1') as string) ?? '';
  }

  setAsOf(date: string): void {
    this.run('INSERT INTO app_ctx (id, as_of_date) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET as_of_date = excluded.as_of_date', [date]);
  }

  /** Run fn with the as-of date temporarily switched; always restores it. Synchronous by design. */
  withAsOf<T>(date: string | null | undefined, fn: () => T): T {
    const prev = this.getAsOf();
    if (!date || date === prev) return fn();
    this.setAsOf(date);
    try {
      return fn();
    } finally {
      this.setAsOf(prev);
    }
  }

  // ---- safe read-only querying (used by the AI copilot's SQL tool) -----------
  /**
   * Runs a single read-only statement. Two independent guards:
   *  1. syntactic: one statement, must start with SELECT / WITH (or EXPLAIN / PRAGMA table_info)
   *  2. engine-level: PRAGMA query_only = ON while it runs, so any write fails inside SQLite.
   */
  queryReadOnly(sql: string, opts: { asOf?: string | null; maxRows?: number } = {}): { columns: string[]; rows: any[][]; totalRows: number; truncated: boolean } {
    const maxRows = opts.maxRows ?? 200;
    const cleaned = stripSqlComments(sql).trim().replace(/;+\s*$/, '');
    if (!cleaned) throw new Error('Empty query.');
    if (hasMultipleStatements(cleaned)) throw new Error('Only a single SQL statement is allowed.');
    if (!/^(select|with|explain)\b/i.test(cleaned)) throw new Error('Only read-only SELECT / WITH queries are allowed.');
    return this.withAsOf(opts.asOf ?? null, () => {
      this.raw.exec('PRAGMA query_only = ON');
      try {
        const stmt = this.raw.prepare(cleaned);
        try {
          const columns = stmt.getColumnNames();
          const rows: any[][] = [];
          let total = 0;
          while (stmt.step()) {
            total++;
            if (rows.length < maxRows) rows.push(stmt.get());
            if (total > 50000) break; // hard stop for runaway result sets
          }
          return { columns, rows, totalRows: total, truncated: total > rows.length };
        } finally {
          stmt.free();
        }
      } finally {
        this.raw.exec('PRAGMA query_only = OFF');
      }
    });
  }

  export(): Uint8Array {
    return this.raw.export();
  }
}

export function stripSqlComments(sql: string): string {
  let out = '';
  let i = 0;
  let quote: string | null = null;
  while (i < sql.length) {
    const ch = sql[i];
    if (quote) {
      out += ch;
      if (ch === quote) {
        if (sql[i + 1] === quote) {
          out += sql[i + 1];
          i++;
        } else quote = null;
      }
      i++;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i++;
    } else if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i++;
    } else if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 2;
      out += ' ';
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

function hasMultipleStatements(sql: string): boolean {
  let quote: string | null = null;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (quote) {
      if (ch === quote) {
        if (sql[i + 1] === quote) i++;
        else quote = null;
      }
    } else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === ';') return true;
  }
  return false;
}
