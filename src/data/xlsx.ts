/**
 * Minimal, dependency-light XLSX reader (zip via fflate + targeted XML scanning).
 *
 * Why hand-rolled: the app must ingest the *original* workbook byte-for-byte in the
 * browser (first load, "Reset to original", and reviewer-supplied changed copies).
 * It only needs cell values, so a ~200 line reader avoids shipping a large
 * spreadsheet library. Output is verified cell-for-cell against openpyxl in
 * tests/ingest.test.ts.
 *
 * Dates: Excel stores typed dates as serial numbers. The source timestamps are IST
 * wall-clock values, so serials are converted with pure UTC arithmetic into naive
 * "YYYY-MM-DD HH:MM:SS" strings. No timezone conversion ever happens.
 */
import { unzipSync, strFromU8 } from 'fflate';

export type Cell = string | number | boolean | null;

export interface SheetData {
  name: string;
  /** Row-major cell values. Row 0 is normally the header. Trailing empties trimmed. */
  rows: Cell[][];
}

const XML_ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeXml(s: string): string {
  if (s.indexOf('&') === -1) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return XML_ENTITIES[e] ?? m;
  });
}

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([\w:.-]+)\s*=\s*"([^"]*)"/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tag))) out[m[1]] = decodeXml(m[2]);
  return out;
}

/** Excel built-in number formats that represent dates/times. */
const BUILTIN_DATE_FMTS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);

function isDateFormatCode(code: string): boolean {
  if (!code || /^general$/i.test(code)) return false;
  // Strip quoted literals, bracketed sections ([Red], [$-409]) and escaped characters.
  const stripped = code.replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '').replace(/_./g, '');
  return /[dmyhs]/i.test(stripped);
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Convert an Excel serial date to a naive ISO-like string (no timezone maths). */
export function excelSerialToIso(serial: number, date1904 = false): string {
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const totalSeconds = Math.round(serial * 86400);
  const d = new Date(epoch + totalSeconds * 1000);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
}

function colIndex(ref: string): number {
  let n = 0;
  for (let i = 0; i < ref.length; i++) {
    const c = ref.charCodeAt(i);
    if (c >= 65 && c <= 90) n = n * 26 + (c - 64);
    else if (c >= 97 && c <= 122) n = n * 26 + (c - 96);
    else break;
  }
  return n - 1;
}

function resolvePath(base: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/');
  parts.pop();
  for (const seg of target.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

export function readXlsx(data: ArrayBuffer | Uint8Array): SheetData[] {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('This file is not a valid .xlsx workbook (could not unzip it).');
  }
  const text = (path: string): string | null => (files[path] ? strFromU8(files[path]) : null);

  const workbookXml = text('xl/workbook.xml');
  if (!workbookXml) throw new Error('Not an .xlsx workbook: xl/workbook.xml is missing.');
  const date1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(workbookXml);

  // Relationships: rId -> worksheet path
  const relsXml = text('xl/_rels/workbook.xml.rels') ?? '';
  const rels: Record<string, string> = {};
  for (const m of relsXml.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const a = attrs(m[1]);
    if (a.Id && a.Target) rels[a.Id] = resolvePath('xl/workbook.xml', a.Target);
  }

  // Shared strings
  const sst: string[] = [];
  const sstXml = text('xl/sharedStrings.xml');
  if (sstXml) {
    for (const m of sstXml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) {
      const inner = (m[1] ?? '').replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
      let s = '';
      for (const t of inner.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) s += decodeXml(t[1] ?? '');
      sst.push(s);
    }
  }

  // Styles -> which cellXfs indexes are date formats
  const dateStyle: boolean[] = [];
  const stylesXml = text('xl/styles.xml');
  if (stylesXml) {
    const custom = new Map<number, string>();
    for (const m of stylesXml.matchAll(/<numFmt\b([^>]*)\/?>/g)) {
      const a = attrs(m[1]);
      if (a.numFmtId) custom.set(Number(a.numFmtId), a.formatCode ?? '');
    }
    const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml);
    if (xfs) {
      for (const m of xfs[1].matchAll(/<xf\b([^>]*?)\/?>/g)) {
        const id = Number(attrs(m[1]).numFmtId ?? 0);
        dateStyle.push(custom.has(id) ? isDateFormatCode(custom.get(id)!) : BUILTIN_DATE_FMTS.has(id));
      }
    }
  }

  const sheets: SheetData[] = [];
  for (const m of workbookXml.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const a = attrs(m[1]);
    const path = rels[a['r:id']] ?? null;
    const xml = path ? text(path) : null;
    if (!a.name || !xml) continue;
    sheets.push({ name: a.name, rows: parseSheet(xml, sst, dateStyle, date1904) });
  }
  if (!sheets.length) throw new Error('The workbook contains no readable worksheets.');
  return sheets;
}

function parseSheet(xml: string, sst: string[], dateStyle: boolean[], date1904: boolean): Cell[][] {
  const rows: Cell[][] = [];
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let rm: RegExpExecArray | null;
  let nextRow = 0;
  while ((rm = rowRe.exec(xml))) {
    const rAttr = /\br="(\d+)"/.exec(rm[1]);
    const rowIdx = rAttr ? Number(rAttr[1]) - 1 : nextRow;
    nextRow = rowIdx + 1;
    const body = rm[2];
    if (!body) continue;
    const row: Cell[] = [];
    let cm: RegExpExecArray | null;
    let nextCol = 0;
    cellRe.lastIndex = 0;
    while ((cm = cellRe.exec(body))) {
      const a = attrs(cm[1]);
      const col = a.r ? colIndex(a.r) : nextCol;
      nextCol = col + 1;
      const inner = cm[2];
      if (inner == null) continue;
      const t = a.t ?? 'n';
      let value: Cell = null;
      if (t === 'inlineStr') {
        let s = '';
        for (const tm of inner.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) s += decodeXml(tm[1] ?? '');
        value = s;
      } else {
        const vm = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(inner);
        if (vm) {
          const raw = decodeXml(vm[1]);
          if (t === 's') value = sst[Number(raw)] ?? '';
          else if (t === 'str' || t === 'e') value = raw;
          else if (t === 'b') value = raw === '1' || raw.toLowerCase() === 'true';
          else if (t === 'd') value = raw.replace('T', ' ').replace(/(\.\d+)?(Z|[+-]\d\d:?\d\d)?$/, '');
          else {
            const num = Number(raw);
            if (raw.trim() === '' || Number.isNaN(num)) value = raw;
            else if (a.s != null && dateStyle[Number(a.s)]) value = excelSerialToIso(num, date1904);
            else value = num;
          }
        }
      }
      if (value === '') value = null;
      if (value != null) {
        while (row.length < col) row.push(null);
        row[col] = value;
      }
    }
    if (row.some((v) => v != null)) {
      while (rows.length < rowIdx) rows.push([]);
      rows[rowIdx] = row;
    }
  }
  // Drop fully empty rows (Google Sheets pads sheets to 1,000 rows).
  return rows.filter((r) => r && r.some((v) => v != null));
}
