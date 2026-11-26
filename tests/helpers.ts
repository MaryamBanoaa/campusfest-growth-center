import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import initSqlJs from 'sql.js';
import { Db } from '../src/data/db';
import { initSchema } from '../src/data/schema';
import { importSheets, type ImportReport } from '../src/data/ingest';
import { readXlsx } from '../src/data/xlsx';

export const ORIGINAL_XLSX = fileURLToPath(new URL('../public/data/attendee-dataset.xlsx', import.meta.url));

export async function emptyDb(): Promise<Db> {
  const SQL = await initSqlJs();
  const db = new Db(new SQL.Database());
  initSchema(db);
  return db;
}

/** Fresh in-memory database loaded from the untouched original workbook. */
export async function originalDb(): Promise<{ db: Db; report: ImportReport }> {
  const db = await emptyDb();
  const sheets = readXlsx(new Uint8Array(readFileSync(ORIGINAL_XLSX)));
  const report = importSheets(db, sheets, 'attendee-dataset.xlsx');
  return { db, report };
}
