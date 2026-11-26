import { useMemo } from 'react';
import { ArrowRight, ChevronRight } from 'lucide-react';
import { useData, useWorkspace } from '../state';
import { getCampaignFunnel, getDailySeries, getFunnel, getKpis, getTargetVersions, type FunnelStage } from '../data/metrics';
import { getGapBridge, getInsights, getProjection, getProjectionBacktest } from '../data/insights';
import { fmtCompact, fmtDate, fmtInr, fmtInrCompact, fmtInt, fmtPct } from '../data/format';
import { BasisTag, Card, InfoTip, Meter, SectionTitle, cx } from '../ui/kit';
import { ChartFrame, ColumnChart, LineChart, ORDINAL, SERIES } from '../ui/charts';
import { InsightCard } from '../ui/InsightCard';
import { METRIC_HELP } from '../data/catalog';

export function Overview() {
  const { asOf, event, navigate } = useWorkspace();
  const k = useData((db) => getKpis(db));
  const funnel = useData((db) => getFunnel(db));
  const proj = useData((db) => getProjection(db));
  const insights = useData((db) => getInsights(db));
  const gap = useData((db) => getGapBridge(db));
  const campaigns = useData((db) => getCampaignFunnel(db));
  // The full series only changes when data changes, not when the as-of date moves.
  const { db, version } = useWorkspace();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const series = useMemo(() => getDailySeries(db), [db, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const targets = useMemo(() => getTargetVersions(db), [db, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const backtest = useMemo(() => getProjectionBacktest(db), [db, version]);

  const pre = k.phase === 'pre_event';
  const x = series.map((p) => p.date);
  const upto = <T,>(vals: T[]) => vals.map((v, i) => (x[i] <= asOf ? v : null));
  const goalAt = (date: string, key: 'registration_goal' | 'unique_external_visitors_goal' | 'identified_external_people_goal' | 'marketing_budget_inr') => {
    let g: number | null = null;
    for (const t of targets) if (t.effective_at.slice(0, 10) <= date) g = t[key];
    return g;
  };
  const markers = [
    ...targets.slice(1).map((t) => ({ x: t.effective_at.slice(0, 10), label: 'Targets revised' })),
    { x: event.event_start_date, label: 'Gates open' },
  ];

  // Projection line: from today's value to the projected value on the last registration day.
  const projLine = x.map((d) => {
    if (!pre || d < asOf || d >= event.event_start_date) return null;
    const span = Math.max(1, proj.days_left_to_register);
    const step = Math.min(span, Math.max(0, Math.round((Date.parse(d) - Date.parse(asOf)) / 86400000)));
    return Math.round(k.external_registrations + ((proj.projected_registrations.mid - k.external_registrations) * step) / span);
  });

  const visitorTone = k.visitor_goal_attainment == null ? 'brand' : k.visitor_goal_attainment >= 1 ? 'good' : k.visitor_goal_attainment >= 0.9 ? 'warn' : 'critical';
  const projVisitorPct = proj.projected_visitors && k.unique_external_visitors_goal ? proj.projected_visitors.mid / k.unique_external_visitors_goal : null;
  const best = [...campaigns].filter((c) => c.registrations > 0).sort((a, b) => (pre ? (a.cost_per_confirmed_inr ?? 1e9) - (b.cost_per_confirmed_inr ?? 1e9) : (a.cost_per_verified_attendee_inr ?? 1e9) - (b.cost_per_verified_attendee_inr ?? 1e9)));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[19px] font-semibold tracking-tight">Command Center</h1>
          <p className="text-[12.5px] text-ink-2">
            {event.event_name} · snapshot at the end of {fmtDate(asOf)} (Asia/Kolkata) · targets: “{k.target_version ?? 'none'}”. Later records are excluded from every number on this page.
          </p>
        </div>
      </div>

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Tile
          label="Verified external visitors"
          help={METRIC_HELP.verified_external_visitors}
          value={pre ? (proj.projected_visitors ? `≈ ${fmtInt(proj.projected_visitors.mid)}` : '—') : fmtInt(k.verified_external_visitors)}
          tag={pre ? 'estimate' : 'measured'}
          sub={pre ? `projected · goal ${fmtInt(k.unique_external_visitors_goal)}` : `of ${fmtInt(k.unique_external_visitors_goal)} goal`}
          meter={pre ? projVisitorPct : k.visitor_goal_attainment}
          tone={pre ? (projVisitorPct == null ? 'brand' : projVisitorPct >= 1 ? 'good' : projVisitorPct >= 0.9 ? 'warn' : 'critical') : visitorTone}
          foot={pre ? `Gates not open yet. Uses the plan-implied show rate (${fmtPct(k.plan_implied_show_rate)}); walk-ins not forecast.` : `${fmtInt(k.registered_visitors)} registered + ${fmtInt(k.walk_in_visitors)} walk-ins`}
          hero
        />
        <Tile
          label="External registrations"
          help={METRIC_HELP.external_registrations}
          value={fmtInt(k.external_registrations)}
          tag="measured"
          sub={`of ${fmtInt(k.registration_goal)} goal`}
          meter={k.registration_goal_attainment}
          tone={k.registration_goal_attainment == null ? 'brand' : k.registration_goal_attainment >= 1 ? 'good' : pre ? 'brand' : k.registration_goal_attainment >= 0.9 ? 'warn' : 'critical'}
          foot={`${fmtInt(k.confirmed_registrations)} confirmed · ${fmtInt(k.waitlisted_registrations)} waitlisted · ${fmtInt(k.pending_interested_registrations)} pending · ${fmtInt(k.cancelled_registrations)} cancelled`}
        />
        <Tile
          label="Identified external people"
          help={METRIC_HELP.identified_external_people}
          value={fmtInt(k.identified_external_people)}
          tag="measured"
          sub={`of ${fmtInt(k.identified_external_people_goal)} goal`}
          meter={k.identified_goal_attainment}
          tone={k.identified_goal_attainment != null && k.identified_goal_attainment >= 1 ? 'good' : 'brand'}
          foot={`${fmtInt(k.identified_via_campaigns)} via campaigns${k.identified_external_people - k.identified_via_campaigns > 0 ? ` + ${fmtInt(k.identified_external_people - k.identified_via_campaigns)} walk-ins` : ''}`}
        />
        <Tile
          label="Marketing spend"
          help={METRIC_HELP.marketing_spend}
          value={fmtInrCompact(k.marketing_spend_inr)}
          tag="measured"
          sub={`of ${fmtInrCompact(k.marketing_budget_inr)} budget`}
          meter={k.budget_utilisation}
          tone={k.budget_utilisation != null && k.budget_utilisation > 1 ? 'critical' : k.budget_utilisation != null && k.budget_utilisation > 0.95 ? 'warn' : 'brand'}
          foot={pre ? `Projected ${fmtInrCompact(proj.projected_spend_inr)} by event · ${fmtPct(k.time_elapsed, 0)} of campaign elapsed` : `${fmtInr(k.budget_remaining_inr)} ${k.budget_remaining_inr != null && k.budget_remaining_inr < 0 ? 'over budget' : 'unspent'}`}
        />
        <Tile
          label={pre ? 'Cost per confirmed registration' : 'Cost per verified visitor'}
          help={pre ? METRIC_HELP.cost_per_confirmed : METRIC_HELP.blended_cost_per_visitor}
          value={fmtInr(pre ? k.cost_per_confirmed_inr : k.blended_cost_per_visitor_inr)}
          tag="measured"
          sub={pre ? `₹ per registration ${fmtInr(k.cost_per_registration_inr)}` : `show rate ${fmtPct(k.show_rate)}`}
          foot={pre ? 'Attendance cost is not observable before gates open.' : `Plan assumed ${fmtPct(k.plan_implied_show_rate)} of registrations would attend; ${fmtPct(k.confirmed_show_rate)} of confirmed did.`}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card
            title="Growth funnel"
            subtitle="Anonymous activity is counted in events; from “identified” onward each stage counts distinct external people."
            actions={
              <button className="chip" onClick={() => navigate('/campaigns')}>
                By campaign <ChevronRight size={12} />
              </button>
            }
          >
            <FunnelView anonymous={funnel.anonymous} people={funnel.people} walkIns={funnel.walkIns} attendedKnown={funnel.attendedKnown} />
          </Card>

          <Card title="Progress against goals" subtitle="Cumulative distinct external people. Goal lines step when a new target version takes effect.">
            <ChartFrame
              legend={[
                { label: 'Identified', color: SERIES[2] },
                { label: 'Registered', color: SERIES[0] },
                { label: 'Confirmed (current status)', color: SERIES[6] },
                ...(pre ? [{ label: 'Projected registrations', color: SERIES[0], dashed: true }] : [{ label: 'Verified visitors', color: SERIES[1] }]),
                { label: 'Registration goal', color: '#9aa0a6', dashed: true },
              ]}
              table={{
                columns: ['Date', 'Identified', 'Registered', 'Confirmed', 'Verified visitors', 'Registration goal'],
                rows: series.filter((p) => p.date <= asOf).map((p) => [fmtDate(p.date), p.cumIdentified, p.cumRegistrations, p.confirmed, p.cumVisitors, goalAt(p.date, 'registration_goal')]),
              }}
              note={pre ? proj.method[0] : undefined}
            >
              <LineChart
                x={x}
                markers={markers}
                series={[
                  { id: 'goal', label: 'Registration goal', color: '#9aa0a6', dashed: true, step: true, quiet: true, values: x.map((d) => goalAt(d, 'registration_goal')) },
                  { id: 'identified', label: 'Identified', color: SERIES[2], values: upto(series.map((p) => p.cumIdentified)) },
                  { id: 'confirmed', label: 'Confirmed', color: SERIES[6], values: upto(series.map((p) => p.confirmed)) },
                  { id: 'registered', label: 'Registered', color: SERIES[0], values: upto(series.map((p) => p.cumRegistrations)) },
                  ...(pre
                    ? [{ id: 'proj', label: 'Projected registrations', color: SERIES[0], dashed: true, values: projLine }]
                    : [{ id: 'visitors', label: 'Verified visitors', color: SERIES[1], values: upto(series.map((p) => (p.date >= event.event_start_date ? p.cumVisitors : null))) }]),
                ]}
                height={250}
                yFormat={fmtCompact}
              />
            </ChartFrame>
          </Card>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <Card title="Spend against budget" subtitle="Cumulative net ledger amount. Credits reduce spend on their posting date.">
              <ChartFrame
                legend={[
                  { label: 'Cumulative spend', color: SERIES[0] },
                  { label: 'Approved budget', color: '#9aa0a6', dashed: true },
                ]}
                table={{ columns: ['Date', 'Spend that day', 'Cumulative', 'Budget'], rows: series.filter((p) => p.date <= asOf && p.spend !== 0).map((p) => [fmtDate(p.date), fmtInr(p.spend), fmtInr(p.cumSpend), fmtInr(goalAt(p.date, 'marketing_budget_inr'))]) }}
              >
                <LineChart
                  x={x}
                  height={190}
                  yFormat={fmtInrCompact}
                  markers={markers}
                  series={[
                    { id: 'budget', label: 'Approved budget', color: '#9aa0a6', dashed: true, step: true, quiet: true, values: x.map((d) => goalAt(d, 'marketing_budget_inr')) },
                    { id: 'spend', label: 'Cumulative spend', color: SERIES[0], area: true, values: upto(series.map((p) => p.cumSpend)) },
                  ]}
                />
              </ChartFrame>
            </Card>
            <Card title="New registrations per day" subtitle="Distinct external people registering for the first time.">
              <ChartFrame table={{ columns: ['Date', 'New registrations'], rows: series.filter((p) => p.date <= asOf && p.registrations > 0).map((p) => [fmtDate(p.date), p.registrations]) }}>
                <ColumnChart data={series.filter((p) => p.date <= asOf && p.date < event.event_start_date).map((p) => ({ x: p.date, y: p.registrations }))} height={190} xFormat={(d) => fmtDate(d, false)} />
              </ChartFrame>
            </Card>
          </div>
        </div>

        <div className="space-y-4">
          <Card
            title={pre ? 'Projected outcome' : 'Where the missing attendees are'}
            subtitle={pre ? 'Run-rate projection using only records up to the as-of date.' : 'People counts are measured in the records; the attendee equivalents are estimates.'}
            actions={<BasisTag basis="estimate" />}
          >
            {pre ? <ProjectionView /> : <GapView />}
          </Card>

          <div>
            <SectionTitle
              hint="Ranked by severity. Each one can become a task."
              right={
                <button className="chip" onClick={() => navigate('/decisions')}>
                  All decisions <ArrowRight size={12} />
                </button>
              }
            >
              What needs attention
            </SectionTitle>
            <div className="space-y-2.5">
              {insights.slice(0, 3).map((i) => (
                <InsightCard key={i.id} insight={i} />
              ))}
              {insights.length === 0 && <p className="text-[12.5px] text-ink-2">Nothing flagged on this date.</p>}
              {insights.length > 3 && (
                <button className="w-full rounded-xl border border-dashed border-hair py-2 text-[12.5px] font-medium text-ink-2 hover:border-brand-300 hover:text-ink" onClick={() => navigate('/decisions')}>
                  {insights.length - 3} more finding{insights.length - 3 === 1 ? '' : 's'} on the Decisions page
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
      <Card className="xl:order-2" title={pre ? 'Cheapest confirmed registrations' : 'Cheapest verified attendees'} subtitle="Cost per outcome by campaign. Click a row to diagnose it.">
        <table className="w-full border-collapse">
          <tbody>
            {best.slice(0, 8).map((c) => (
              <tr key={c.campaign_id} className="cursor-pointer hover:bg-[#f7f8f9]" onClick={() => navigate(`/campaigns/${c.campaign_id}`)}>
                <td className="td !px-1">{c.campaign_name}</td>
                <td className="td num !px-1 font-semibold">{fmtInr(pre ? c.cost_per_confirmed_inr : c.cost_per_verified_attendee_inr)}</td>
                <td className="td num !px-1 text-ink-2">{pre ? `${fmtInt(c.confirmed)} conf.` : `${fmtPct(c.show_rate, 0)} show`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {backtest.length > 0 && (
        <Card className="xl:col-span-2" title="How good is the projection? (backtest)" subtitle="What the same run-rate method would have projected on each past date, against the final outcome. No hindsight is used: each point only sees records up to its own date.">
          <ChartFrame
            legend={[
              { label: 'Projected registrations', color: SERIES[0] },
              { label: 'Final registrations', color: '#9aa0a6', dashed: true },
              { label: 'Projected visitors (registered only)', color: SERIES[1] },
              { label: 'Final verified visitors', color: '#c2c2c2', dashed: true },
            ]}
            table={{ columns: ['Projection date', 'Projected registrations', 'Final registrations', 'Projected visitors', 'Final verified visitors'], rows: backtest.map((b) => [fmtDate(b.date), b.projected_registrations, b.actual_registrations, b.projected_visitors, b.actual_visitors]) }}
            note="Early-campaign projections swing because the run-rate is still ramping; from late March the method lands within about 3% of final registrations. Visitor projections exclude walk-ins by design."
          >
            <LineChart
              x={backtest.map((b) => b.date)}
              height={190}
              series={[
                { id: 'ar', label: 'Final registrations', color: '#9aa0a6', dashed: true, quiet: true, values: backtest.map((b) => b.actual_registrations) },
                { id: 'av', label: 'Final verified visitors', color: '#c2c2c2', dashed: true, quiet: true, values: backtest.map((b) => b.actual_visitors) },
                { id: 'pr', label: 'Projected registrations', color: SERIES[0], values: backtest.map((b) => b.projected_registrations) },
                { id: 'pv', label: 'Projected visitors (registered only)', color: SERIES[1], values: backtest.map((b) => b.projected_visitors) },
              ]}
            />
          </ChartFrame>
        </Card>
      )}
      </div>
    </div>
  );

  function ProjectionView() {
    const goal = proj.registration_goal;
    return (
      <div className="space-y-3 text-[12.5px]">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">Registrations by close</div>
            <div className="text-[22px] font-semibold leading-tight">{fmtInt(proj.projected_registrations.mid)}</div>
            <div className="text-ink-2">
              range {fmtInt(proj.projected_registrations.low)}–{fmtInt(proj.projected_registrations.high)} · goal {fmtInt(goal)}
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">Verified visitors</div>
            <div className="text-[22px] font-semibold leading-tight">{proj.projected_visitors ? `≈ ${fmtInt(proj.projected_visitors.mid)}` : '—'}</div>
            <div className="text-ink-2">goal {fmtInt(proj.visitor_goal)} · walk-ins excluded</div>
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg bg-[#f7f8f9] p-2.5">
          <Row k="Current run-rate (14d)" v={`${proj.reg_rate_14d.toFixed(1)} / day`} />
          <Row k="Needed to hit goal" v={proj.required_daily_registrations == null ? '—' : `${proj.required_daily_registrations.toFixed(1)} / day`} />
          <Row k="Registration days left" v={fmtInt(proj.days_left_to_register)} />
          <Row k="Show rate used" v={`${fmtPct(proj.show_rate_used)} (plan-implied)`} />
        </dl>
        <ul className="space-y-1 text-[11.5px] leading-snug text-ink-2">
          {proj.method.map((m, i) => (
            <li key={i}>• {m}</li>
          ))}
        </ul>
      </div>
    );
  }

  function GapView() {
    const short = gap.gap ?? 0;
    return (
      <div className="space-y-3 text-[12.5px]">
        <div className="flex items-baseline justify-between">
          <div>
            <span className="text-[22px] font-semibold">{short > 0 ? fmtInt(short) : 'Goal met'}</span>
            <span className="ml-1.5 text-ink-2">{short > 0 ? `short of the ${fmtInt(gap.goal)} goal` : `(${fmtInt(gap.actual)} of ${fmtInt(gap.goal)})`}</span>
          </div>
        </div>
        <div className="space-y-2">
          {gap.items.map((it) => (
            <div key={it.key}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-ink">{it.label}</span>
                <span className="shrink-0 font-semibold tabular-nums">≈ +{fmtInt(it.est_attendees)}</span>
              </div>
              <div className="text-[11px] text-ink-3">{it.basis}</div>
            </div>
          ))}
        </div>
        <div className="rounded-lg bg-[#f7f8f9] p-2.5 text-[12px] leading-snug text-ink-2">
          Fixing the two operational leaks alone (unconfirmed registrations and gate failures) is worth about{' '}
          <span className="font-semibold text-ink">+{fmtInt(gap.items.filter((i) => ['waitlist', 'stale_interested', 'denied', 'pending'].includes(i.key)).reduce((s, i) => s + i.est_attendees, 0))}</span> attendees
          {short > 0 ? `, against a gap of ${fmtInt(short)}` : ''}. These are estimates: the first two apply the observed confirmed → attended rate.
        </div>
      </div>
    );
  }
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-ink-2">{k}</dt>
      <dd className="font-semibold tabular-nums text-ink">{v}</dd>
    </div>
  );
}

function Tile({ label, value, sub, meter, tone = 'brand', foot, help, tag, hero }: { label: string; value: string; sub?: string; meter?: number | null; tone?: 'brand' | 'good' | 'warn' | 'critical'; foot?: string; help?: string; tag?: 'measured' | 'estimate'; hero?: boolean }) {
  return (
    <div className={cx('card flex flex-col p-3.5', hero && 'col-span-2 lg:col-span-1')}>
      <div className="flex items-center justify-between gap-1.5">
        <div className="flex min-w-0 items-center gap-1 text-[11.5px] font-medium text-ink-2">
          <span className="truncate">{label}</span>
          {help && <InfoTip text={help} />}
        </div>
        {tag === 'estimate' && <BasisTag basis="estimate" />}
      </div>
      <div className={cx('mt-1 font-semibold leading-none tracking-tight', hero ? 'text-[34px]' : 'text-[26px]')}>{value}</div>
      {sub && <div className="mt-1.5 text-[12px] text-ink-2">{sub}</div>}
      {meter !== undefined && (
        <div className="mt-2 flex items-center gap-2">
          <Meter value={meter} tone={tone} />
          <span className="w-9 shrink-0 text-right text-[11.5px] font-semibold tabular-nums text-ink">{meter == null ? '—' : fmtPct(meter, 0)}</span>
        </div>
      )}
      {foot && <div className="mt-2 text-[11px] leading-snug text-ink-3">{foot}</div>}
    </div>
  );
}

function FunnelView({ anonymous, people, walkIns, attendedKnown }: { anonymous: FunnelStage[]; people: FunnelStage[]; walkIns: number; attendedKnown: boolean }) {
  const max = Math.max(1, people[0]?.value ?? 1);
  const sessions = anonymous.find((s) => s.key === 'sessions')?.value ?? 0;
  const identified = people[0]?.value ?? 0;
  return (
    <div className="space-y-4">
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-2">Anonymous activity · event counts, not people</div>
        <div className="flex flex-wrap items-stretch gap-1.5">
          {anonymous.map((s, i) => (
            <div key={s.key} className="flex items-center gap-1.5">
              {i > 0 && (
                <div className="flex flex-col items-center px-0.5 text-[11px] text-ink-2">
                  <span className="font-semibold tabular-nums text-ink">{fmtPct(s.conversion, s.conversion != null && s.conversion < 0.1 ? 2 : 1)}</span>
                  <ChevronRight size={13} />
                </div>
              )}
              <div className="rounded-lg bg-[#f4f5f7] px-3 py-2">
                <div className="text-[17px] font-semibold leading-tight tabular-nums">{fmtInt(s.value)}</div>
                <div className="text-[11.5px] text-ink-2">{s.label}</div>
              </div>
            </div>
          ))}
        </div>
        <p className="mt-1.5 text-[11.5px] text-ink-3">
          {fmtPct(sessions ? identified / sessions : null)} of landing sessions became an identified person. Reach and impressions cannot be de-duplicated across days, so they are never read as people.
        </p>
      </div>
      <div>
        <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-2">Identified external people · distinct</div>
        <div className="space-y-1.5">
          {people.map((s, i) => {
            const unknown = s.key === 'attended' && !attendedKnown;
            const w = unknown ? 0 : (s.value / max) * 100;
            const prev = i > 0 ? people[i - 1].value : null;
            return (
              <div key={s.key} className="flex items-center gap-2">
                <div className="w-[136px] shrink-0 text-[12.5px] text-ink">{s.label}</div>
                <div className="relative h-[22px] flex-1">
                  <div className="absolute inset-y-0 left-0 rounded-r-[4px] transition-all duration-300" style={{ width: `${w}%`, background: ORDINAL[Math.min(i, ORDINAL.length - 1)] }} />
                  {s.key === 'attended' && attendedKnown && walkIns > 0 && (
                    <div className="absolute inset-y-0 rounded-r-[4px]" style={{ left: `calc(${w}% + 2px)`, width: `${(walkIns / max) * 100}%`, background: '#f47230' }} title={`${fmtInt(walkIns)} walk-ins with no registration`} />
                  )}
                </div>
                <div className="w-[64px] shrink-0 text-right text-[13px] font-semibold tabular-nums">{unknown ? '—' : fmtInt(s.value)}</div>
                <div className="w-[118px] shrink-0 text-right text-[11.5px] tabular-nums text-ink-2">
                  {i === 0 ? '' : unknown ? 'not observable yet' : `${fmtPct(s.conversion)} · −${fmtInt((prev ?? 0) - s.value)}`}
                </div>
              </div>
            );
          })}
        </div>
        {attendedKnown && walkIns > 0 && (
          <p className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-ink-2">
            <span className="inline-block h-2.5 w-2.5 rounded-[3px] bg-[#f47230]" /> + {fmtInt(walkIns)} walk-ins with no registration or campaign = {fmtInt((people[people.length - 1]?.value ?? 0) + walkIns)} verified external visitors
          </p>
        )}
      </div>
    </div>
  );
}
