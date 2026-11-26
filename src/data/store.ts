/**
 * Browser workspace: SQLite (WASM) in memory, persisted to IndexedDB after every change.
 *
 * - First visit / factory reset: the ORIGINAL workbook shipped with the app (public/data/attendee-dataset.xlsx,
 *   byte-identical to the file provided with the assignment) is parsed in the browser and loaded.
 * - Every later visit: the saved workspace is restored, so edits, tasks and decisions survive reloads.
 */
import initSqlJs from 'sql.js';
import wasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { Db } from './db';
import { parseCsv } from './csv';
import { importSheets, nowIst, type ImportReport } from './ingest';
import { createTables, recreateViews, initSchema, getSetting, setSetting, SCHEMA_VERSION } from './schema';
import { seedAppData } from './seed';
import { readXlsx, type SheetData } from './xlsx';

export const ORIGINAL_DATASET_URL = `${import.meta.env.BASE_URL}data/attendee-dataset.xlsx`;
export const ORIGINAL_DATASET_LABEL = 'Attendee Dataset.xlsx (original, as provided)';

const IDB_NAME = 'campusfest-growth-center';
const IDB_STORE = 'workspace';
const IDB_KEY = 'main';

function openIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(): Promise<Uint8Array | null> {
  const idb = await openIdb();
  try {
    return await new Promise((resolve, reject) => {
      const req = idb.transaction(IDB_STORE, 'readonly').objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => {
        const v = req.result;
        resolve(v ? (v instanceof Uint8Array ? v : new Uint8Array(v)) : null);
      };
      req.onerror = () => reject(req.error);
    });
  } finally {
    idb.close();
  }
}

async function idbPut(bytes: Uint8Array): Promise<void> {
  const idb = await openIdb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(bytes, IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    idb.close();
  }
}

async function idbClear(): Promise<void> {
  const idb = await openIdb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(IDB_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    idb.close();
  }
}

let sqlPromise: ReturnType<typeof initSqlJs> | null = null;
function getSql() {
  if (!sqlPromise) sqlPromise = initSqlJs({ locateFile: () => wasmUrl });
  return sqlPromise;
}

async function fetchOriginalSheets(): Promise<SheetData[]> {
  const res = await fetch(ORIGINAL_DATASET_URL);
  if (!res.ok) throw new Error(`Could not load the bundled dataset (${res.status}).`);
  return readXlsx(await res.arrayBuffer());
}

export interface OpenResult {
  db: Db;
  restored: boolean;
  report: ImportReport | null;
}

export async function openWorkspace(): Promise<OpenResult> {
  const SQL = await getSql();
  let saved: Uint8Array | null = null;
  try {
    saved = await idbGet();
  } catch {
    saved = null; // private mode / storage blocked: run in memory only
  }
  if (saved && saved.byteLength > 0) {
    try {
      const db = new Db(new SQL.Database(saved));
      const version = Number(db.scalar("SELECT value FROM settings WHERE key = 'schema_version'") ?? 0);
      const hasData = Number(db.scalar('SELECT COUNT(*) FROM campaigns') ?? 0) > 0;
      if (hasData && version === SCHEMA_VERSION) {
        createTables(db);
        recreateViews(db);
        return { db, restored: true, report: null };
      }
    } catch {
      /* corrupted or outdated workspace: fall through to a clean load */
    }
  }
  const db = new Db(new SQL.Database());
  initSchema(db);
  const report = importSheets(db, await fetchOriginalSheets(), ORIGINAL_DATASET_LABEL);
  seedAppData(db);
  setSetting(db, 'dataset_state', { kind: 'original', loaded_at: nowIst(), file: ORIGINAL_DATASET_LABEL });
  await persistNow(db);
  return { db, restored: false, report };
}

export async function persistNow(db: Db): Promise<void> {
  await idbPut(db.export());
}

/** Re-load the untouched original workbook into the source tables (tasks, decisions, bets and settings are kept). */
export async function reloadOriginal(db: Db): Promise<ImportReport> {
  const report = importSheets(db, await fetchOriginalSheets(), ORIGINAL_DATASET_LABEL);
  db.run("DELETE FROM change_log WHERE entity IN ('campaign_daily', 'targets', 'source_row')");
  db.run("DELETE FROM campaigns WHERE origin = 'app' AND campaign_id NOT IN (SELECT campaign_id FROM campaign_daily)");
  setSetting(db, 'dataset_state', { kind: 'original', loaded_at: nowIst(), file: ORIGINAL_DATASET_LABEL });
  return report;
}

/** Wipe everything (including tasks and decisions) and start again from the original dataset. */
export async function factoryReset(): Promise<void> {
  await idbClear();
}

/** Import a reviewer-supplied workbook (.xlsx) or a set of CSV files that follow the source layout. */
export async function importFiles(db: Db, files: File[]): Promise<ImportReport> {
  const sheets: SheetData[] = [];
  for (const f of files) {
    const name = f.name.toLowerCase();
    if (name.endsWith('.xlsx')) sheets.push(...readXlsx(await f.arrayBuffer()));
    else if (name.endsWith('.csv')) sheets.push({ name: f.name.replace(/\.csv$/i, ''), rows: parseCsv(await f.text()) });
    else throw new Error(`Unsupported file "${f.name}". Upload an .xlsx workbook or .csv files.`);
  }
  const label = files.map((f) => f.name).join(', ');
  const report = importSheets(db, sheets, label);
  db.run("INSERT INTO change_log (at, actor, entity, entity_id, action, detail) VALUES (?, 'user', 'dataset', ?, 'import', ?)", [nowIst(), label, JSON.stringify(report.tables)]);
  setSetting(db, 'dataset_state', { kind: 'imported', loaded_at: nowIst(), file: label });
  return report;
}

export function datasetState(db: Db): { kind: 'original' | 'imported'; loaded_at: string; file: string } {
  return getSetting(db, 'dataset_state', { kind: 'original' as const, loaded_at: '', file: ORIGINAL_DATASET_LABEL });
}

export function downloadBlob(filename: string, data: Uint8Array | string, mime: string): void {
  const blob = new Blob([data as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
