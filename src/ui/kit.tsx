import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, CircleAlert, Info, OctagonX, Pause, TrendingUp, Wrench, X } from 'lucide-react';

export const cx = (...parts: Array<string | false | null | undefined>): string => parts.filter(Boolean).join(' ');

// ---------------------------------------------------------------------------------------------
export function Card({ title, subtitle, actions, children, className, pad = true }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && (
        <header className="flex items-start justify-between gap-3 px-4 pt-3.5">
          <div className="min-w-0">
            {title && <h3 className="text-[13.5px] font-semibold leading-snug text-ink">{title}</h3>}
            {subtitle && <p className="mt-0.5 text-[12px] leading-snug text-ink-2">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
        </header>
      )}
      <div className={pad ? 'p-4' : ''}>{children}</div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
type Tone = 'neutral' | 'good' | 'warn' | 'serious' | 'critical' | 'brand';
const TONE: Record<Tone, string> = {
  neutral: 'bg-[#f1f2f4] text-ink-2',
  good: 'bg-good-bg text-good-text',
  warn: 'bg-warn-bg text-warn-text',
  serious: 'bg-serious-bg text-serious-text',
  critical: 'bg-critical-bg text-critical-text',
  brand: 'bg-brand-50 text-brand-700',
};
export function Badge({ tone = 'neutral', children, icon, title, className }: { tone?: Tone; children: ReactNode; icon?: ReactNode; title?: string; className?: string }) {
  return (
    <span title={title} className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold', TONE[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

const VERDICT: Record<string, { tone: Tone; label: string; Icon: typeof TrendingUp }> = {
  scale: { tone: 'good', label: 'Scale', Icon: TrendingUp },
  change: { tone: 'warn', label: 'Change', Icon: Wrench },
  hold: { tone: 'neutral', label: 'Hold', Icon: Pause },
  stop: { tone: 'critical', label: 'Stop', Icon: OctagonX },
};
export function VerdictBadge({ verdict, className }: { verdict: string; className?: string }) {
  const v = VERDICT[verdict] ?? VERDICT.hold;
  return (
    <Badge tone={v.tone} className={className} icon={<v.Icon size={12} strokeWidth={2.4} />}>
      {v.label}
    </Badge>
  );
}

const SEVERITY: Record<string, { tone: Tone; label: string; Icon: typeof TrendingUp }> = {
  critical: { tone: 'critical', label: 'Critical', Icon: OctagonX },
  warning: { tone: 'warn', label: 'Watch', Icon: AlertTriangle },
  good: { tone: 'good', label: 'Good', Icon: CheckCircle2 },
  info: { tone: 'neutral', label: 'Note', Icon: CircleAlert },
};
export function SeverityBadge({ severity }: { severity: string }) {
  const s = SEVERITY[severity] ?? SEVERITY.info;
  return (
    <Badge tone={s.tone} icon={<s.Icon size={12} strokeWidth={2.4} />}>
      {s.label}
    </Badge>
  );
}

const STATUS_TONE: Record<string, Tone> = { todo: 'neutral', in_progress: 'brand', blocked: 'critical', done: 'good', active: 'good', planned: 'neutral', paused: 'warn', stopped: 'critical', completed: 'neutral' };
export const STATUS_LABEL: Record<string, string> = { todo: 'To do', in_progress: 'In progress', blocked: 'Blocked', done: 'Done', active: 'Active', planned: 'Planned', paused: 'Paused', stopped: 'Stopped', completed: 'Completed' };
export function StatusBadge({ status }: { status: string }) {
  return <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{STATUS_LABEL[status] ?? status}</Badge>;
}
const PRIORITY_TONE: Record<string, Tone> = { high: 'critical', medium: 'warn', low: 'neutral' };
export function PriorityBadge({ priority }: { priority: string }) {
  return <Badge tone={PRIORITY_TONE[priority] ?? 'neutral'}>{priority[0].toUpperCase() + priority.slice(1)}</Badge>;
}

/** Marks whether a number is read straight from records or involves an assumption. */
export function BasisTag({ basis }: { basis: 'measured' | 'estimate' | 'assumption' | 'sourced' }) {
  const map = {
    measured: { tone: 'brand' as Tone, label: 'Measured', title: 'Computed directly from the source records' },
    estimate: { tone: 'warn' as Tone, label: 'Estimate', title: 'Involves an assumption that is stated alongside' },
    assumption: { tone: 'warn' as Tone, label: 'Assumption', title: 'A planning input chosen by the team; editable' },
    sourced: { tone: 'neutral' as Tone, label: 'Sourced', title: 'External published figure; see README sources' },
  };
  const m = map[basis];
  return (
    <Badge tone={m.tone} title={m.title}>
      {m.label}
    </Badge>
  );
}

// ---------------------------------------------------------------------------------------------
type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
const BTN: Record<BtnVariant, string> = {
  primary: 'bg-brand-500 text-white hover:bg-brand-600 border border-brand-600/20 shadow-sm',
  secondary: 'bg-white text-ink border border-hair hover:border-brand-300 hover:bg-brand-50/40',
  ghost: 'text-ink-2 hover:bg-[#eff0f2] hover:text-ink border border-transparent',
  danger: 'bg-white text-critical-text border border-critical/30 hover:bg-critical-bg',
};
export function Button({ variant = 'secondary', size = 'md', icon, children, className, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: BtnVariant; size?: 'sm' | 'md'; icon?: ReactNode }) {
  return (
    <button
      {...rest}
      className={cx(
        'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-300 disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-7 px-2 text-[12px]' : 'h-8 px-3 text-[13px]',
        BTN[variant],
        className,
      )}
    >
      {icon}
      {children}
    </button>
  );
}

// ---------------------------------------------------------------------------------------------
export function InfoTip({ text, className }: { text: ReactNode; className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <span className={cx('relative inline-flex align-middle', className)} onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label="More information" onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} className="rounded-full text-ink-3 hover:text-ink-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-300">
        <Info size={13} />
      </button>
      {open && (
        <span role="tooltip" className="absolute left-1/2 top-5 z-40 w-64 -translate-x-1/2 rounded-lg bg-ink px-2.5 py-2 text-[11.5px] font-normal normal-case leading-snug tracking-normal text-white shadow-pop">
          {text}
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------------------------
export function Modal({ open, onClose, title, subtitle, children, footer, wide }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/30 p-4 pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" className={cx('w-full animate-fade-in rounded-2xl bg-white shadow-pop outline-none', wide ? 'max-w-3xl' : 'max-w-lg')}>
        <header className="flex items-start justify-between gap-3 border-b border-hair px-5 py-3.5">
          <div>
            <h2 className="text-[15px] font-semibold">{title}</h2>
            {subtitle && <p className="mt-0.5 text-[12px] text-ink-2">{subtitle}</p>}
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-md p-1 text-ink-2 hover:bg-[#eff0f2]">
            <X size={16} />
          </button>
        </header>
        <div className="max-h-[68vh] overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex items-center justify-end gap-2 border-t border-hair px-5 py-3">{footer}</footer>}
      </div>
    </div>
  );
}

export function Field({ label, children, hint, className }: { label: string; children: ReactNode; hint?: string; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-ink-3">{hint}</span>}
    </label>
  );
}

export function Empty({ title, hint, action }: { title: string; hint?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-hair px-4 py-8 text-center">
      <p className="text-[13px] font-medium text-ink">{title}</p>
      {hint && <p className="max-w-sm text-[12px] text-ink-2">{hint}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: Array<{ id: T; label: ReactNode; count?: number }>; value: T; onChange: (id: T) => void }) {
  return (
    <div className="flex items-center gap-1 border-b border-hair">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={cx('-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-[13px] font-medium transition', value === t.id ? 'border-brand-500 text-ink' : 'border-transparent text-ink-2 hover:text-ink')}
        >
          {t.label}
          {t.count != null && <span className="rounded-full bg-[#eff0f2] px-1.5 text-[11px] text-ink-2">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** A thin progress track; the unfilled track is a lighter step of the same hue. */
export function Meter({ value, tone = 'brand', height = 6 }: { value: number | null; tone?: 'brand' | 'good' | 'warn' | 'critical'; height?: number }) {
  const pct = value == null ? 0 : Math.max(0, Math.min(1, value));
  const fill = { brand: '#257de0', good: '#0aac23', warn: '#f2a600', critical: '#dc3c3d' }[tone];
  const track = { brand: '#dcebfd', good: '#d9f2de', warn: '#fdeec8', critical: '#f9dcdc' }[tone];
  return (
    <div className="w-full overflow-hidden rounded-full" style={{ height, background: track }} role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct * 100)}>
      <div className="h-full rounded-full transition-all duration-300" style={{ width: `${pct * 100}%`, background: fill }} />
    </div>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="rounded border border-hair bg-[#f4f5f7] px-1 py-px font-mono text-[10.5px] text-ink-2">{children}</kbd>;
}

export function SectionTitle({ children, hint, right }: { children: ReactNode; hint?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-2 mt-1 flex items-end justify-between gap-3">
      <div>
        <h2 className="text-[13px] font-semibold uppercase tracking-wide text-ink-2">{children}</h2>
        {hint && <p className="mt-0.5 text-[12px] text-ink-2">{hint}</p>}
      </div>
      {right}
    </div>
  );
}
