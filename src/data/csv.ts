/** Small RFC-4180 CSV parser / serializer (quoted fields, embedded commas, quotes and newlines). */
import type { Cell } from './xlsx';

export function parseCsv(text: string): Cell[][] {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // BOM
  const rows: Cell[][] = [];
  let row: Cell[] = [];
  let field = '';
  let inQuotes = false;
  let quoted = false;
  const pushField = () => {
    if (quoted) row.push(field);
    else {
      const trimmed = field.trim();
      row.push(trimmed === '' ? null : trimmed);
    }
    field = '';
    quoted = false;
  };
  const pushRow = () => {
    pushField();
    if (row.some((v) => v != null && v !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"' && field.trim() === '') {
      inQuotes = true;
      quoted = true;
      field = '';
    } else if (ch === ',') pushField();
    else if (ch === '\n') pushRow();
    else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      pushRow();
    } else field += ch;
  }
  if (field !== '' || row.length) pushRow();
  return rows;
}

export function toCsv(columns: string[], rows: Array<Record<string, unknown>>): string {
  const esc = (v: unknown) => {
    if (v == null) return '';
    const s = String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map(esc).join(',')];
  for (const r of rows) lines.push(columns.map((c) => esc(r[c])).join(','));
  return lines.join('\n');
}
