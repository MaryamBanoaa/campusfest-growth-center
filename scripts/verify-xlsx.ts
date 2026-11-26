// Dev check: compare our XLSX reader against an openpyxl-built SQLite copy of the same workbook.
// usage: tsx scripts/verify-xlsx.ts <workbook.xlsx> <openpyxl.sqlite>
import { readFileSync } from 'node:fs';
import initSqlJs from 'sql.js';
import { readXlsx } from '../src/data/xlsx';

const [, , xlsxPath, dbPath] = process.argv;
const SQL = await initSqlJs();
const ref = new SQL.Database(new Uint8Array(readFileSync(dbPath)));
const t0 = performance.now();
const sheets = readXlsx(new Uint8Array(readFileSync(xlsxPath)));
console.log(`parsed ${sheets.length} sheets in ${(performance.now() - t0).toFixed(0)} ms`);
let bad = 0;
for (const sh of sheets) {
  const table = 'raw_' + sh.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const res = ref.exec(`select * from "${table}"`)[0];
  const header = sh.rows[0];
  const body = sh.rows.slice(1);
  const cols = res.columns;
  let mism = 0;
  if (JSON.stringify(header.slice(0, cols.length)) !== JSON.stringify(cols)) { console.log('  header mismatch', header, cols); mism++; }
  if (body.length !== res.values.length) { console.log(`  row count mismatch ${body.length} vs ${res.values.length}`); mism++; }
  for (let i = 0; i < Math.min(body.length, res.values.length); i++) {
    for (let j = 0; j < cols.length; j++) {
      const a = body[i][j] ?? null;
      let b: any = res.values[i][j] ?? null;
      if (typeof a === 'boolean') b = b === 1 || b === 'True' || b === true;
      if (a !== b && !(typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-9)) {
        if (mism < 5) console.log(`  cell mismatch [${sh.name}] r${i + 2} c${cols[j]}:`, JSON.stringify(a), 'vs', JSON.stringify(b));
        mism++;
      }
    }
  }
  console.log(`${mism ? 'FAIL' : 'ok  '} ${sh.name}: ${body.length} rows x ${cols.length} cols${mism ? ` (${mism} mismatches)` : ''}`);
  bad += mism;
}
console.log(bad ? `TOTAL MISMATCHES: ${bad}` : 'ALL SHEETS MATCH openpyxl');
process.exit(bad ? 1 : 0);
