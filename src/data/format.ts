/** Number / date formatting shared by the UI, the insight engine and the copilot tools (Indian digit grouping, INR). */

const intFmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });

export const fmtInt = (n: number | null | undefined): string => (n == null || Number.isNaN(n) ? '—' : intFmt.format(Math.round(n)));

export const fmtNum = (n: number | null | undefined, digits = 1): string =>
  n == null || Number.isNaN(n) ? '—' : new Intl.NumberFormat('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n);

/** x is a fraction (0.6875 -> "68.8%") */
export const fmtPct = (x: number | null | undefined, digits = 1): string => (x == null || Number.isNaN(x) ? '—' : `${(x * 100).toFixed(digits)}%`);

export const fmtPp = (pp: number | null | undefined, digits = 1): string => (pp == null || Number.isNaN(pp) ? '—' : `${pp > 0 ? '+' : ''}${pp.toFixed(digits)} pp`);

export const fmtInr = (n: number | null | undefined, digits = 0): string =>
  n == null || Number.isNaN(n)
    ? '—'
    : `${n < 0 ? '−' : ''}₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(Math.abs(n))}`;

/** Compact INR in lakh / crore: 274000 -> ₹2.74L */
export const fmtInrCompact = (n: number | null | undefined): string => {
  if (n == null || Number.isNaN(n)) return '—';
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (a >= 1e7) return `${sign}₹${trim(a / 1e7, 2)}Cr`;
  if (a >= 1e5) return `${sign}₹${trim(a / 1e5, 2)}L`;
  if (a >= 1e3) return `${sign}₹${trim(a / 1e3, 1)}K`;
  return `${sign}₹${trim(a, 0)}`;
};

/** Compact counts: 1029015 -> 10.3L, 32070 -> 32.1K */
export const fmtCompact = (n: number | null | undefined): string => {
  if (n == null || Number.isNaN(n)) return '—';
  const a = Math.abs(n);
  const sign = n < 0 ? '−' : '';
  if (a >= 1e7) return `${sign}${trim(a / 1e7, 2)}Cr`;
  if (a >= 1e5) return `${sign}${trim(a / 1e5, 1)}L`;
  if (a >= 1e4) return `${sign}${trim(a / 1e3, 1)}K`;
  return `${sign}${intFmt.format(Math.round(a))}`;
};

function trim(n: number, digits: number): string {
  const s = n.toFixed(digits);
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
}

export const fmtSigned = (n: number | null | undefined): string => (n == null || Number.isNaN(n) ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${intFmt.format(Math.abs(Math.round(n)))}`);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** '2025-04-12' -> '12 Apr 2025' (pure string maths; no timezone involved) */
export const fmtDate = (iso: string | null | undefined, withYear = true): string => {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  if (!y || !m || !d) return String(iso);
  return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`;
};

export const fmtDateTime = (iso: string | null | undefined): string => {
  if (!iso) return '—';
  return `${fmtDate(iso)}, ${iso.slice(11, 16)}`;
};

export const todayIso = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
