import { useMemo } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Database, LayoutDashboard, ListChecks, Megaphone, Scale, Sparkles, Target, CheckCircle2, Loader2, TriangleAlert } from 'lucide-react';
import { WorkspaceProvider, useData, useWorkspace } from './state';
import { addDays, diffDays, getTargetVersions, phaseFor } from './data/metrics';
import { fmtDate } from './data/format';
import { datasetState } from './data/store';
import { cx } from './ui/kit';
import { TaskEditorProvider } from './ui/TaskModal';
import { Overview } from './pages/Overview';
import { Campaigns } from './pages/Campaigns';
import { Decisions } from './pages/Decisions';
import { PlanPage } from './pages/Plan';
import { Execution } from './pages/Execution';
import { DataPage } from './pages/DataPage';
import { CopilotPanel } from './copilot/CopilotPanel';

const NAV = [
  { path: '/overview', label: 'Command Center', sub: 'Measure', Icon: LayoutDashboard },
  { path: '/campaigns', label: 'Campaigns', sub: 'Diagnose', Icon: Megaphone },
  { path: '/decisions', label: 'Decisions', sub: 'Scale · change · stop', Icon: Scale },
  { path: '/plan', label: 'Plan & Bets', sub: '2027 model', Icon: Target },
  { path: '/execution', label: 'Execution', sub: 'Tasks · owners', Icon: ListChecks },
  { path: '/data', label: 'Data', sub: 'Source · definitions', Icon: Database },
];

export default function App() {
  return (
    <WorkspaceProvider fallback={({ error }) => <Boot error={error} />}>
      <TaskEditorProvider>
        <Shell />
      </TaskEditorProvider>
    </WorkspaceProvider>
  );
}

function Boot({ error }: { error: string | null }) {
  return (
    <div className="flex h-full items-center justify-center">
      <div className="max-w-md px-6 text-center">
        {error ? (
          <>
            <TriangleAlert className="mx-auto mb-3 text-critical" size={28} />
            <h1 className="text-[15px] font-semibold">The workspace could not be opened</h1>
            <p className="mt-1 text-[13px] text-ink-2">{error}</p>
            <button className="mt-4 rounded-lg border border-hair bg-white px-3 py-1.5 text-[13px] font-medium" onClick={() => window.location.reload()}>
              Try again
            </button>
          </>
        ) : (
          <>
            <Loader2 className="mx-auto mb-3 animate-spin text-brand-500" size={26} />
            <h1 className="text-[15px] font-semibold">Opening the Growth Center</h1>
            <p className="mt-1 text-[13px] text-ink-2">Loading the campaign database in your browser. The first visit parses the original workbook (about 28,000 records).</p>
          </>
        )}
      </div>
    </div>
  );
}

function Shell() {
  const { route, copilotOpen, toasts } = useWorkspace();
  const page = route.split('/')[1] || 'overview';
  return (
    <div className="flex h-full">
      <Sidebar active={`/${page}`} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar />
        <main className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-[1320px] px-5 pb-16 pt-4">
            {page === 'overview' && <Overview />}
            {page === 'campaigns' && <Campaigns campaignId={route.split('/')[2] ?? null} />}
            {page === 'decisions' && <Decisions />}
            {page === 'plan' && <PlanPage />}
            {page === 'execution' && <Execution />}
            {page === 'data' && <DataPage />}
          </div>
        </main>
      </div>
      {copilotOpen && <CopilotPanel />}
      <div className="pointer-events-none fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2">
        {toasts.map((t) => (
          <div key={t.id} className={cx('pointer-events-auto animate-fade-in rounded-lg px-3 py-2 text-[12.5px] font-medium text-white shadow-pop', t.kind === 'error' ? 'bg-critical' : 'bg-ink')}>
            {t.text}
          </div>
        ))}
      </div>
    </div>
  );
}

function Sidebar({ active }: { active: string }) {
  const { navigate, saveState, db, version, event } = useWorkspace();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ds = useMemo(() => datasetState(db), [db, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const edits = useMemo(() => Number(db.scalar("SELECT COUNT(*) FROM change_log WHERE entity IN ('campaign_daily','targets','source_row')") ?? 0), [db, version]);
  const openTasks = useData((d) => Number(d.scalar("SELECT COUNT(*) FROM tasks WHERE status <> 'done'") ?? 0));
  return (
    <aside className="flex w-[216px] shrink-0 flex-col border-r border-hair bg-white">
      <div className="flex items-center gap-2.5 px-4 pb-3 pt-4">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-500 text-white">
          <svg width="18" height="18" viewBox="0 0 32 32" aria-hidden>
            <path d="M6 23l7-9 5 5 8-12" fill="none" stroke="white" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <div className="min-w-0 leading-tight">
          <div className="truncate text-[13.5px] font-semibold">Growth Center</div>
          <div className="truncate text-[11px] text-ink-2">{event.event_name} · attendees</div>
        </div>
      </div>
      <nav className="flex-1 space-y-0.5 px-2">
        {NAV.map(({ path, label, sub, Icon }) => (
          <button
            key={path}
            onClick={() => navigate(path)}
            className={cx('flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left', active === path ? 'bg-brand-50 text-brand-700' : 'text-ink-2 hover:bg-[#f4f5f7] hover:text-ink')}
            aria-current={active === path ? 'page' : undefined}
          >
            <Icon size={16} strokeWidth={active === path ? 2.3 : 1.9} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] font-medium leading-tight">{label}</span>
              <span className={cx('block truncate text-[10.5px] leading-tight', active === path ? 'text-brand-600/80' : 'text-ink-3')}>{sub}</span>
            </span>
            {path === '/execution' && openTasks > 0 && <span className="rounded-full bg-[#eff0f2] px-1.5 text-[10.5px] font-semibold text-ink-2">{openTasks}</span>}
          </button>
        ))}
      </nav>
      <div className="space-y-1.5 border-t border-hair px-4 py-3 text-[11px] text-ink-2">
        <button onClick={() => navigate('/data')} className="block w-full text-left hover:text-ink">
          <span className="font-semibold text-ink">{ds.kind === 'original' ? 'Original dataset' : 'Imported dataset'}</span>
          <span className="block truncate">{edits > 0 ? `${edits} manual edit${edits === 1 ? '' : 's'} on top` : ds.kind === 'original' ? 'untouched source records' : ds.file}</span>
        </button>
        <div className="flex items-center gap-1.5">
          {saveState === 'saving' ? <Loader2 size={12} className="animate-spin" /> : saveState === 'error' ? <TriangleAlert size={12} className="text-critical" /> : <CheckCircle2 size={12} className="text-good" />}
          {saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Could not save (storage blocked)' : 'All changes saved in this browser'}
        </div>
      </div>
    </aside>
  );
}

function TopBar() {
  const { asOf, setAsOf, event, askCopilot, copilotOpen, setCopilotOpen, db, version } = useWorkspace();
  const min = event.history_start;
  const max = event.history_end;
  const total = Math.max(1, diffDays(max, min));
  const idx = Math.max(0, Math.min(total, diffDays(asOf, min)));
  const phase = phaseFor(asOf, event);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const targets = useMemo(() => getTargetVersions(db), [db, version]);
  const presets = useMemo(() => {
    const p: Array<{ label: string; date: string; hint: string }> = [];
    const clamp = (d: string) => (d < min ? min : d > max ? max : d);
    targets.slice(1).forEach((t) => p.push({ label: 'Targets revised', date: clamp(t.effective_at.slice(0, 10)), hint: t.target_version ?? '' }));
    p.push({ label: 'T-28', date: clamp(addDays(event.event_start_date, -28)), hint: '4 weeks before gates open' });
    p.push({ label: 'T-7', date: clamp(addDays(event.event_start_date, -7)), hint: '1 week before gates open' });
    p.push({ label: 'Day 1', date: clamp(event.event_start_date), hint: 'End of the first event day' });
    p.push({ label: 'Final', date: max, hint: 'End of the covered history' });
    return p.filter((x, i, a) => a.findIndex((y) => y.date === x.date) === i).sort((a, b) => a.date.localeCompare(b.date));
  }, [targets, event, min, max]);
  const dte = diffDays(event.event_start_date, asOf);
  const phaseText = phase === 'pre_event' ? `Pre-event · ${dte} day${dte === 1 ? '' : 's'} to gates` : phase === 'event_live' ? 'Event in progress' : 'Post-event';
  return (
    <header className="z-30 flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-hair bg-white/95 px-5 py-2.5 backdrop-blur">
      <div className="flex items-center gap-2">
        <CalendarDays size={15} className="text-ink-2" />
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">As of end of</span>
        <button aria-label="Previous day" disabled={asOf <= min} onClick={() => setAsOf(addDays(asOf, -1))} className="rounded-md border border-hair p-1 text-ink-2 hover:text-ink disabled:opacity-40">
          <ChevronLeft size={14} />
        </button>
        <input type="date" aria-label="As-of date" className="input h-8 w-[140px] font-medium" min={min} max={max} value={asOf} onChange={(e) => e.target.value && setAsOf(e.target.value < min ? min : e.target.value > max ? max : e.target.value)} />
        <button aria-label="Next day" disabled={asOf >= max} onClick={() => setAsOf(addDays(asOf, 1))} className="rounded-md border border-hair p-1 text-ink-2 hover:text-ink disabled:opacity-40">
          <ChevronRight size={14} />
        </button>
      </div>
      <input type="range" aria-label="Scrub the as-of date" min={0} max={total} value={idx} onChange={(e) => setAsOf(addDays(min, Number(e.target.value)))} className="h-1.5 w-40 cursor-pointer accent-brand-500 lg:w-56" />
      <div className="flex flex-wrap items-center gap-1.5">
        {presets.map((p) => (
          <button key={p.label + p.date} title={`${fmtDate(p.date)} · ${p.hint}`} onClick={() => setAsOf(p.date)} className={cx('chip', asOf === p.date && 'chip-active')}>
            {p.label}
          </button>
        ))}
      </div>
      <span className={cx('rounded-md px-2 py-1 text-[11.5px] font-semibold', phase === 'pre_event' ? 'bg-brand-50 text-brand-700' : phase === 'event_live' ? 'bg-warn-bg text-warn-text' : 'bg-[#f1f2f4] text-ink-2')}>{phaseText}</span>
      <div className="ml-auto flex items-center gap-2">
        <button onClick={() => (copilotOpen ? setCopilotOpen(false) : askCopilot())} className={cx('inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold transition', copilotOpen ? 'bg-brand-50 text-brand-700' : 'bg-ink text-white hover:bg-black')}>
          <Sparkles size={14} />
          {copilotOpen ? 'Hide copilot' : 'Ask the copilot'}
        </button>
      </div>
    </header>
  );
}
