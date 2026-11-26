/**
 * Source-data ingestion: workbook sheets (or CSV files) -> normalised, de-duplicated tables.
 *
 * Rules implemented here come straight from the dataset's own "Read me":
 *  - "Some exact records repeat with the same stable ID after an import retry. Deduplicate identical source IDs."
 *      -> one row per stable ID. Exact copies are dropped and counted; if the same ID arrives with DIFFERENT
 *         content the last copy wins and it is reported as a conflict.
 *  - "All source timestamps include +05:30" -> everything is normalised to naive IST wall-clock text.
 *  - Names are display labels; stable IDs are the keys -> names are kept only on dimension tables.
 */
import type { Db } from './db';
import type { Cell, SheetData } from './xlsx';
import { excelSerialToIso } from './xlsx';
import { SOURCE_TABLES } from './schema';

type ColType = 'text' | 'int' | 'date' | 'datetime' | 'bool';
interface ColSpec {
  name: string;
  type: ColType;
  required?: boolean;
}
interface TableSpec {
  table: string;
  aliases: string[];
  id?: string;
  columns: ColSpec[];
  /** extra header columns read for building the team dictionary, not stored on the table */
  extras?: string[];
}

const SPECS: TableSpec[] = [
  {
    table: 'event',
    aliases: ['event', 'event.csv'],
    columns: [
      { name: 'event_name', type: 'text', required: true },
      { name: 'history_start', type: 'date' },
      { name: 'history_end', type: 'date' },
      { name: 'event_starts_at', type: 'datetime', required: true },
      { name: 'event_ends_at', type: 'datetime' },
      { name: 'timezone', type: 'text' },
      { name: 'currency', type: 'text' },
      { name: 'fictional', type: 'bool' },
    ],
  },
  {
    table: 'targets',
    aliases: ['targets', 'targets.csv'],
    columns: [
      { name: 'effective_at', type: 'datetime', required: true },
      { name: 'target_version', type: 'text' },
      { name: 'identified_external_people_goal', type: 'int' },
      { name: 'registration_goal', type: 'int' },
      { name: 'unique_external_visitors_goal', type: 'int' },
      { name: 'marketing_budget_inr', type: 'int' },
    ],
  },
  {
    table: 'campaigns',
    aliases: ['campaigns', 'campaigns.csv'],
    id: 'campaign_id',
    extras: ['owner_name'],
    columns: [
      { name: 'campaign_id', type: 'text', required: true },
      { name: 'campaign_name', type: 'text', required: true },
      { name: 'channel', type: 'text' },
      { name: 'target_audience', type: 'text' },
      { name: 'objective', type: 'text' },
      { name: 'owner_id', type: 'text' },
      { name: 'created_at', type: 'datetime' },
      { name: 'planned_start_at', type: 'datetime' },
      { name: 'planned_end_at', type: 'datetime' },
    ],
  },
  {
    table: 'campaign_daily',
    aliases: ['daily marketing', 'campaign_daily', 'campaign_daily.csv', 'daily_marketing'],
    id: 'activity_id',
    extras: ['owner_name'],
    columns: [
      { name: 'activity_id', type: 'text', required: true },
      { name: 'campaign_id', type: 'text', required: true },
      { name: 'activity_date', type: 'date', required: true },
      { name: 'impressions', type: 'int' },
      { name: 'clicks', type: 'int' },
      { name: 'reported_reach', type: 'int' },
      { name: 'landing_page_sessions', type: 'int' },
      { name: 'registration_starts', type: 'int' },
      { name: 'marketing_spend_inr', type: 'int' },
      { name: 'platform', type: 'text' },
      { name: 'owner_id', type: 'text' },
    ],
  },
  {
    table: 'people',
    aliases: ['people', 'people.csv'],
    id: 'person_id',
    extras: ['owner_name'],
    columns: [
      { name: 'person_id', type: 'text', required: true },
      { name: 'person_name', type: 'text' },
      { name: 'person_type', type: 'text', required: true },
      { name: 'first_seen_at', type: 'datetime' },
      { name: 'first_touch_source', type: 'text' },
      { name: 'first_campaign_id', type: 'text' },
      { name: 'owner_id', type: 'text' },
    ],
  },
  {
    table: 'interactions',
    aliases: ['interest and engagement', 'lead_interactions', 'lead_interactions.csv', 'interactions'],
    id: 'interaction_id',
    extras: ['owner_name'],
    columns: [
      { name: 'interaction_id', type: 'text', required: true },
      { name: 'person_id', type: 'text', required: true },
      { name: 'campaign_id', type: 'text' },
      { name: 'occurred_at', type: 'datetime', required: true },
      { name: 'event_type', type: 'text', required: true },
      { name: 'detail', type: 'text' },
      { name: 'owner_id', type: 'text' },
    ],
  },
  {
    table: 'registrations',
    aliases: ['registrations', 'registrations.csv'],
    id: 'registration_id',
    extras: ['owner_name'],
    columns: [
      { name: 'registration_id', type: 'text', required: true },
      { name: 'person_id', type: 'text', required: true },
      { name: 'campaign_id', type: 'text' },
      { name: 'registered_at', type: 'datetime', required: true },
      { name: 'owner_id', type: 'text' },
    ],
  },
  {
    table: 'registration_history',
    aliases: ['registration history', 'registration_history', 'registration_history.csv'],
    id: 'history_id',
    extras: ['owner_name'],
    columns: [
      { name: 'history_id', type: 'text', required: true },
      { name: 'registration_id', type: 'text', required: true },
      { name: 'person_id', type: 'text' },
      { name: 'campaign_id', type: 'text' },
      { name: 'effective_at', type: 'datetime', required: true },
      { name: 'status', type: 'text', required: true },
      { name: 'owner_id', type: 'text' },
    ],
  },
  {
    table: 'checkins',
    aliases: ['check-ins', 'checkins', 'checkins.csv', 'check ins', 'check_ins'],
    id: 'event_id',
    extras: ['owner_name'],
    columns: [
      { name: 'event_id', type: 'text', required: true },
      { name: 'person_id', type: 'text', required: true },
      { name: 'registration_id', type: 'text' },
      { name: 'campaign_id', type: 'text' },
      { name: 'occurred_at', type: 'datetime', required: true },
      { name: 'result', type: 'text', required: true },
      { name: 'verification', type: 'text' },
      { name: 'source', type: 'text' },
      { name: 'owner_id', type: 'text' },
    ],
  },
];

export interface TableImportReport {
  table: string;
  sheet: string;
  rowsRead: number;
  rowsKept: number;
  exactDuplicates: number;
  conflictingDuplicates: number;
  rowsSkipped: number;
}
export interface ImportReport {
  sourceFile: string;
  importedAt: string;
  tables: TableImportReport[];
  warnings: string[];
  duplicates: Array<{ table: string; id: string; copies: number; conflict: boolean }>;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** Normalise any supported timestamp representation to naive IST 'YYYY-MM-DD HH:MM:SS'. Returns null if unparseable. */
export function normalizeTimestamp(v: Cell): string | null {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return excelSerialToIso(v);
  if (typeof v === 'boolean') return null;
  const s = String(v).trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(s);
  if (!m) return null;
  const [, y, mo, d, hh = '00', mi = '00', ss = '00', off] = m;
  if (!off || off === '+05:30' || off === '+0530') return `${y}-${mo}-${d} ${hh}:${mi}:${ss}`;
  // Different offset: convert to IST.
  let offsetMin = 0;
  if (off !== 'Z') {
    const sign = off[0] === '-' ? -1 : 1;
    const digits = off.slice(1).replace(':', '');
    offsetMin = sign * (Number(digits.slice(0, 2)) * 60 + Number(digits.slice(2, 4)));
  }
  const utc = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(hh), Number(mi), Number(ss)) - offsetMin * 60000;
  const ist = new Date(utc + 330 * 60000);
  return `${ist.getUTCFullYear()}-${pad(ist.getUTCMonth() + 1)}-${pad(ist.getUTCDate())} ${pad(ist.getUTCHours())}:${pad(ist.getUTCMinutes())}:${pad(ist.getUTCSeconds())}`;
}

function convert(v: Cell, type: ColType): { value: string | number | null; ok: boolean } {
  if (v == null || v === '') return { value: null, ok: true };
  switch (type) {
    case 'text':
      return { value: String(v).trim() || null, ok: true };
    case 'int': {
      const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, '').trim());
      return Number.isFinite(n) ? { value: Math.round(n), ok: true } : { value: null, ok: false };
    }
    case 'bool': {
      if (typeof v === 'boolean') return { value: v ? 1 : 0, ok: true };
      const s = String(v).trim().toLowerCase();
      return { value: s === 'true' || s === '1' || s === 'yes' ? 1 : 0, ok: true };
    }
    case 'date': {
      const ts = normalizeTimestamp(v);
      return ts ? { value: ts.slice(0, 10), ok: true } : { value: null, ok: false };
    }
    case 'datetime': {
      const ts = normalizeTimestamp(v);
      return ts ? { value: ts, ok: true } : { value: null, ok: false };
    }
  }
}

const normName = (s: string) => s.toLowerCase().replace(/\.csv$/, '').replace(/[^a-z0-9]+/g, ' ').trim();

function findSpec(sheetName: string): TableSpec | undefined {
  const n = normName(sheetName);
  return SPECS.find((s) => s.aliases.some((a) => normName(a) === n));
}

export function nowIst(): string {
  const d = new Date(Date.now() + 330 * 60000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

/**
 * Replace all source tables with the contents of the given sheets.
 * App-owned tables (tasks, decisions, bets, settings, campaign_mgmt) are left untouched.
 */
export function importSheets(db: Db, sheets: SheetData[], sourceFile: string): ImportReport {
  const report: ImportReport = { sourceFile, importedAt: nowIst(), tables: [], warnings: [], duplicates: [] };
  const matched = new Map<string, { spec: TableSpec; sheet: SheetData }>();
  for (const sheet of sheets) {
    const spec = findSpec(sheet.name);
    if (spec && !matched.has(spec.table)) matched.set(spec.table, { spec, sheet });
  }
  const missing = SOURCE_TABLES.filter((t) => !matched.has(t));
  if (missing.length === SOURCE_TABLES.length) {
    throw new Error(
      'None of the expected sheets were found. Expected sheets such as "Campaigns", "Daily Marketing", "People", "Registrations", "Registration History", "Check-ins".',
    );
  }
  // A partial upload (e.g. only a changed "Daily Marketing" sheet) replaces just the tables it contains.
  for (const t of missing) report.warnings.push(`Sheet for "${t}" not found - existing ${t} data was kept unchanged.`);

  const team = new Map<string, Map<string, number>>();
  const noteOwner = (id: unknown, name: unknown) => {
    if (!id || !name) return;
    const key = String(id);
    if (!team.has(key)) team.set(key, new Map());
    const names = team.get(key)!;
    names.set(String(name), (names.get(String(name)) ?? 0) + 1);
  };

  db.transaction(() => {
    for (const { spec, sheet } of matched.values()) {
      const header = (sheet.rows[0] ?? []).map((h) => (h == null ? '' : String(h).trim().toLowerCase()));
      const idx = (name: string) => header.indexOf(name);
      const missingCols = spec.columns.filter((c) => c.required && idx(c.name) === -1).map((c) => c.name);
      if (missingCols.length) throw new Error(`Sheet "${sheet.name}" is missing required column(s): ${missingCols.join(', ')}.`);
      const colIdx = spec.columns.map((c) => idx(c.name));
      const ownerIdIdx = idx('owner_id');
      const ownerNameIdx = idx('owner_name');

      const tr: TableImportReport = { table: spec.table, sheet: sheet.name, rowsRead: 0, rowsKept: 0, exactDuplicates: 0, conflictingDuplicates: 0, rowsSkipped: 0 };
      const byId = new Map<string, { row: Array<string | number | null>; copies: number; conflict: boolean }>();
      const plain: Array<Array<string | number | null>> = [];
      let badCells = 0;

      for (let r = 1; r < sheet.rows.length; r++) {
        const src = sheet.rows[r];
        if (!src || !src.some((v) => v != null && v !== '')) continue;
        tr.rowsRead++;
        const row: Array<string | number | null> = [];
        let skip = false;
        spec.columns.forEach((c, i) => {
          const cell = colIdx[i] === -1 ? null : (src[colIdx[i]] ?? null);
          const { value, ok } = convert(cell, c.type);
          if (!ok) badCells++;
          if (c.required && value == null) skip = true;
          row.push(c.type === 'int' && value == null && !c.required && c.name !== 'marketing_budget_inr' && !c.name.endsWith('_goal') ? 0 : value);
        });
        if (skip) {
          tr.rowsSkipped++;
          continue;
        }
        if (ownerIdIdx !== -1 && ownerNameIdx !== -1) noteOwner(src[ownerIdIdx], src[ownerNameIdx]);
        if (spec.id) {
          const id = String(row[spec.columns.findIndex((c) => c.name === spec.id)]);
          const prev = byId.get(id);
          if (!prev) byId.set(id, { row, copies: 1, conflict: false });
          else {
            const same = JSON.stringify(prev.row) === JSON.stringify(row);
            prev.copies++;
            if (same) tr.exactDuplicates++;
            else {
              tr.conflictingDuplicates++;
              prev.conflict = true;
              prev.row = row; // last copy wins
            }
          }
        } else plain.push(row);
      }

      db.run(`DELETE FROM ${spec.table}`);
      const cols = spec.columns.map((c) => c.name);
      const stmt = db.raw.prepare(`INSERT INTO ${spec.table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
      try {
        const rows = spec.id ? [...byId.values()].map((v) => v.row) : plain;
        for (const row of rows) {
          stmt.run(row as any);
          tr.rowsKept++;
        }
      } finally {
        stmt.free();
      }
      if (spec.id) {
        for (const [id, v] of byId) if (v.copies > 1) report.duplicates.push({ table: spec.table, id, copies: v.copies, conflict: v.conflict });
      }
      if (badCells) report.warnings.push(`${sheet.name}: ${badCells} cell(s) could not be parsed and were stored as empty.`);
      if (tr.rowsSkipped) report.warnings.push(`${sheet.name}: ${tr.rowsSkipped} row(s) skipped because a required value was missing.`);
      report.tables.push(tr);
    }

    // Reference sheets (kept verbatim; shown in the Data page and available to the copilot).
    const readme = sheets.find((s) => normName(s.name) === 'read me' || normName(s.name) === 'readme');
    if (readme) {
      db.run('DELETE FROM source_readme');
      for (const r of readme.rows.slice(1)) db.run('INSERT INTO source_readme (topic, description) VALUES (?, ?)', [r[0] ?? null, r[1] ?? null] as any);
    }
    const guide = sheets.find((s) => normName(s.name) === 'field guide');
    if (guide) {
      db.run('DELETE FROM field_guide');
      for (const r of guide.rows.slice(1)) db.run('INSERT INTO field_guide (source_table, field, data_type, meaning) VALUES (?, ?, ?, ?)', [r[0] ?? null, r[1] ?? null, r[2] ?? null, r[3] ?? null] as any);
    }

    // Team dictionary: most frequent display name per owner_id (source rows only are replaced).
    if (team.size) {
      db.run("DELETE FROM team WHERE origin = 'source'");
      for (const [id, names] of team) {
        const best = [...names.entries()].sort((a, b) => b[1] - a[1])[0][0];
        db.run("INSERT INTO team (owner_id, owner_name, origin) VALUES (?, ?, 'source') ON CONFLICT(owner_id) DO UPDATE SET owner_name = excluded.owner_name", [id, best]);
      }
    }

    // Import log + duplicate register (data-quality evidence).
    db.run('DELETE FROM import_log');
    db.run('DELETE FROM dq_duplicates');
    for (const t of report.tables) {
      db.run('INSERT INTO import_log (imported_at, source_file, table_name, rows_read, rows_kept, exact_duplicates, conflicting_duplicates, rows_skipped) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
        report.importedAt,
        sourceFile,
        t.table,
        t.rowsRead,
        t.rowsKept,
        t.exactDuplicates,
        t.conflictingDuplicates,
        t.rowsSkipped,
      ]);
    }
    for (const d of report.duplicates) db.run('INSERT INTO dq_duplicates (table_name, record_id, copies, conflict) VALUES (?, ?, ?, ?)', [d.table, d.id, d.copies, d.conflict ? 1 : 0]);

    // Make sure every campaign has a management row.
    db.run("INSERT OR IGNORE INTO campaign_mgmt (campaign_id, status) SELECT campaign_id, 'active' FROM campaigns");

    // Keep the as-of date inside the covered history window.
    const ev = db.get<{ history_start: string | null; history_end: string | null }>('SELECT history_start, history_end FROM event LIMIT 1');
    const current = db.getAsOf();
    const end = ev?.history_end ?? db.scalar<string>('SELECT MAX(activity_date) FROM campaign_daily') ?? current;
    const start = ev?.history_start ?? db.scalar<string>('SELECT MIN(activity_date) FROM campaign_daily') ?? current;
    if (end && (!current || current > end || (start && current < start))) db.setAsOf(end);
  });

  return report;
}
