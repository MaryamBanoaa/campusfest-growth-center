import { useMemo, useState } from 'react';
import { ArrowLeft, Check, ListPlus, Pencil, Plus, Scale, Sparkles, Trash2, X } from 'lucide-react';
import { useData, useWorkspace } from '../state';
import { getCampaignFunnel, getDailySeries, getFunnel, getKpis } from '../data/metrics';
import { getPortfolio, getRecommendations } from '../data/insights';
import { CAMPAIGN_STATUSES, deleteDaily, listCampaigns, listDaily, listTasks, listTeam, logDecision, updateCampaign, upsertDaily, type DailyRow } from '../data/mutations';
import { fmtCompact, fmtDate, fmtInr, fmtInrCompact, fmtInt, fmtPct } from '../data/format';
import { Button, Card, Empty, Field, PriorityBadge, StatusBadge, VerdictBadge, cx } from '../ui/kit';
import { ChartFrame, ColumnChart, LineChart, ORDINAL, SERIES } from '../ui/charts';
import { useTaskEditor } from '../ui/TaskModal';

const NUM_FIELDS: Array<[keyof DailyRow, string]> = [
  ['impressions', 'Impressions'],
  ['clicks', 'Clicks'],
  ['reported_reach', 'Reach'],
  ['landing_page_sessions', 'Sessions'],
  ['registration_starts', 'Form starts'],
  ['marketing_spend_inr', 'Spend ₹'],
];

export function CampaignDetail({ campaignId }: { campaignId: string }) {
  const { db, version, asOf, event, navigate, mutate, toast, askCopilot } = useWorkspace();
  const { openTask } = useTaskEditor();
  const rows = useData((d) => getCampaignFunnel(d));
  const k = useData((d) => getKpis(d));
  const recs = useData((d) => getRecommendations(d));
  const funnel = useData((d) => getFunnel(d, null, campaignId), [campaignId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const series = useMemo(() => getDailySeries(db, campaignId), [db, version, campaignId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const record = useMemo(() => listCampaigns(db).find((c) => c.campaign_id === campaignId), [db, version, campaignId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const daily = useMemo(() => listDaily(db, campaignId), [db, version, campaignId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tasks = useMemo(() => listTasks(db, { campaign_id: campaignId }), [db, version, campaignId]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const team = useMemo(() => listTeam(db), [db, version]);
  const row = rows.find((r) => r.campaign_id === campaignId);
  const rec = recs.items.find((r) => r.campaign_id === campaignId);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [adding, setAdding] = useState(false);
  const [showAll, setShowAll] = useState(false);

  if (!row || !record) {
    return (
      <Empty
        title={`Campaign ${campaignId} was not found`}
        action={
          <Button onClick={() => navigate('/campaigns')} icon={<ArrowLeft size={14} />}>
            Back to campaigns
          </Button>
        }
      />
    );
  }
  const pre = k.phase === 'pre_event';
  const pf = getPortfolio(rows, !pre);
  const x = series.map((p) => p.date);
  const upto = (vals: Array<number | null>) => vals.map((v, i) => (x[i] <= asOf ? v : null));
  const max = Math.max(1, funnel.people[0]?.value ?? 1);
  const overCap = record.budget_cap_inr != null && row.spend_inr > record.budget_cap_inr;

  const startEdit = (d: DailyRow) => {
    setEditingId(d.activity_id);
    setDraft({ activity_date: d.activity_date, ...Object.fromEntries(NUM_FIELDS.map(([f]) => [f, String(d[f])])) });
  };
  const startAdd = () => {
    setAdding(true);
    setEditingId(null);
    setDraft({ activity_date: asOf, ...Object.fromEntries(NUM_FIELDS.map(([f]) => [f, ''])) });
  };
  const save = (activityId?: string) => {
    try {
      mutate((d) => upsertDaily(d, { activity_id: activityId, campaign_id: campaignId, activity_date: draft.activity_date, ...(Object.fromEntries(NUM_FIELDS.map(([f]) => [f, draft[f as string] === '' ? 0 : Number(draft[f as string])])) as any) }));
      toast(activityId ? 'Daily record updated. All analytics recalculated.' : 'Daily record added. All analytics recalculated.');
      setEditingId(null);
      setAdding(false);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
  };
  const editorCells = (
    <>
      <td className="td">
        <input type="date" className="input h-7 w-[132px]" value={draft.activity_date ?? ''} onChange={(e) => setDraft({ ...draft, activity_date: e.target.value })} />
      </td>
      {NUM_FIELDS.map(([f]) => (
        <td key={f as string} className="td">
          <input className="input h-7 w-full min-w-[72px] text-right tabular-nums" inputMode="numeric" value={draft[f as string] ?? ''} onChange={(e) => setDraft({ ...draft, [f]: e.target.value.replace(/[^\d-]/g, '') })} placeholder="0" />
        </td>
      ))}
    </>
  );

  return (
    <div className="space-y-4">
      <div>
        <button className="mb-1.5 inline-flex items-center gap-1 text-[12px] font-medium text-ink-2 hover:text-ink" onClick={() => navigate('/campaigns')}>
          <ArrowLeft size={13} /> All campaigns
        </button>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-[19px] font-semibold tracking-tight">{row.campaign_name}</h1>
              {rec && <VerdictBadge verdict={rec.verdict} />}
              <StatusBadge status={record.status} />
            </div>
            <p className="text-[12.5px] text-ink-2">
              {campaignId} · {row.channel ?? 'no channel'} · owner {row.owner_name ?? 'unassigned'} · as of {fmtDate(asOf)}
              {record.origin === 'app' ? ' · created in this tool' : ''}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              aria-label="Campaign status"
              className="input h-8 w-[130px]"
              value={record.status}
              onChange={(e) => {
                mutate((d) => updateCampaign(d, campaignId, { status: e.target.value }));
                toast(`Status set to ${e.target.value}`);
              }}
            >
              {CAMPAIGN_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s[0].toUpperCase() + s.slice(1)}
                </option>
              ))}
            </select>
            <Button icon={<Sparkles size={14} />} onClick={() => askCopilot(`Diagnose ${row.campaign_name} (${campaignId}) as of the current date: how is it performing against the other campaigns, where is its bottleneck, and what should we do?`)}>
              Diagnose with copilot
            </Button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Mini label="Spend" value={fmtInr(row.spend_inr)} sub={record.budget_cap_inr != null ? `cap ${fmtInr(record.budget_cap_inr)}${overCap ? ' · over' : ''}` : `${fmtPct(row.share_of_spend, 0)} of all spend`} bad={overCap} />
        <Mini label="Registered" value={fmtInt(row.registrations)} sub={`${fmtPct(row.share_of_registrations, 0)} of all`} />
        <Mini label="Confirmed" value={fmtInt(row.confirmed)} sub={`${fmtPct(row.registered_to_confirmed)} of registered`} />
        <Mini label="Attended (verified)" value={pre ? '—' : fmtInt(row.verified_attendees)} sub={pre ? 'gates not open' : `${fmtPct(row.share_of_attendees, 0)} of attributed`} />
        <Mini label="Show rate" value={fmtPct(row.show_rate)} sub={`portfolio ${fmtPct(pf.show_rate)}`} bad={row.show_rate != null && pf.show_rate != null && row.show_rate < pf.show_rate - 0.1} />
        <Mini
          label={pre ? '₹ per confirmed' : '₹ per attendee'}
          value={fmtInr(pre ? row.cost_per_confirmed_inr : row.cost_per_verified_attendee_inr)}
          sub={`blended ${fmtInr(pre ? pf.cost_per_confirmed : pf.cost_per_attendee)}`}
          bad={(() => {
            const v = pre ? row.cost_per_confirmed_inr : row.cost_per_verified_attendee_inr;
            const b = pre ? pf.cost_per_confirmed : pf.cost_per_attendee;
            return v != null && b != null && v > b * 1.5;
          })()}
        />
        <Mini label="Programme downloads" value={fmtPct(row.programme_download_rate)} sub={`portfolio ${fmtPct(pf.programme_download_rate)}`} bad={row.programme_download_rate != null && pf.programme_download_rate != null && row.programme_download_rate < pf.programme_download_rate * 0.7} />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          <Card title="Funnel for this campaign" subtitle={`${fmtInt(row.impressions)} impressions → ${fmtInt(row.clicks)} clicks → ${fmtInt(row.landing_sessions)} landing sessions (anonymous events), then distinct external people:`}>
            <div className="space-y-1.5">
              {funnel.people.map((s, i) => {
                const unknown = s.key === 'attended' && !funnel.attendedKnown;
                return (
                  <div key={s.key} className="flex items-center gap-2">
                    <div className="w-[136px] shrink-0 text-[12.5px]">{s.label}</div>
                    <div className="relative h-[20px] flex-1">
                      <div className="absolute inset-y-0 left-0 rounded-r-[4px]" style={{ width: `${unknown ? 0 : (s.value / max) * 100}%`, background: ORDINAL[Math.min(i, ORDINAL.length - 1)] }} />
                    </div>
                    <div className="w-[56px] shrink-0 text-right text-[13px] font-semibold tabular-nums">{unknown ? '—' : fmtInt(s.value)}</div>
                    <div className="w-[70px] shrink-0 text-right text-[11.5px] tabular-nums text-ink-2">{i === 0 || unknown ? '' : fmtPct(s.conversion)}</div>
                  </div>
                );
              })}
            </div>
            <p className="mt-2 text-[11.5px] text-ink-3">
              {fmtInt(row.cancelled)} cancelled · {fmtInt(row.waitlisted)} waitlisted · {fmtInt(row.pending_interested)} still “interested”. {fmtPct(row.session_to_identified)} of landing sessions became an identified person (portfolio {fmtPct(pf.session_to_identified)}).
            </p>
          </Card>

          <Card title="Cumulative people over time" subtitle="Stops at the as-of date.">
            <ChartFrame
              legend={[
                { label: 'Identified', color: SERIES[2] },
                { label: 'Registered', color: SERIES[0] },
                { label: 'Confirmed', color: SERIES[6] },
                ...(pre ? [] : [{ label: 'Attended', color: SERIES[1] }]),
              ]}
              table={{ columns: ['Date', 'Identified', 'Registered', 'Confirmed', 'Attended'], rows: series.filter((p) => p.date <= asOf).map((p) => [fmtDate(p.date), p.cumIdentified, p.cumRegistrations, p.confirmed, p.cumVisitors]) }}
            >
              <LineChart
                x={x}
                height={210}
                yFormat={fmtCompact}
                markers={[{ x: event.event_start_date, label: 'Gates open' }]}
                series={[
                  { id: 'identified', label: 'Identified', color: SERIES[2], values: upto(series.map((p) => p.cumIdentified)) },
                  { id: 'confirmed', label: 'Confirmed', color: SERIES[6], values: upto(series.map((p) => p.confirmed)) },
                  { id: 'registered', label: 'Registered', color: SERIES[0], values: upto(series.map((p) => p.cumRegistrations)) },
                  ...(pre ? [] : [{ id: 'attended', label: 'Attended', color: SERIES[1], values: upto(series.map((p) => (p.date >= event.event_start_date ? p.cumVisitors : null))) }]),
                ]}
              />
            </ChartFrame>
          </Card>

          <Card title="Daily spend" subtitle="Net ledger amount per day; negative bars are vendor credits.">
            <ChartFrame table={{ columns: ['Date', 'Spend'], rows: series.filter((p) => p.date <= asOf && p.spend !== 0).map((p) => [fmtDate(p.date), fmtInr(p.spend)]) }}>
              <ColumnChart data={series.filter((p) => p.date <= asOf).map((p) => ({ x: p.date, y: p.spend }))} height={140} yFormat={(n) => fmtInrCompact(n)} xFormat={(d) => fmtDate(d, false)} />
            </ChartFrame>
          </Card>
        </div>

        <div className="space-y-4">
          {rec && (
            <Card title="Recommendation" subtitle={rec.rule} actions={<VerdictBadge verdict={rec.verdict} />}>
              <h4 className="text-[13.5px] font-semibold">{rec.headline}</h4>
              <ul className="mt-2 space-y-1.5 text-[12.5px] leading-snug text-ink-2">
                {rec.reasons.map((r, i) => (
                  <li key={i}>• {r}</li>
                ))}
              </ul>
              <div className="mt-3 text-[11px] font-semibold uppercase tracking-wide text-ink-2">Suggested action</div>
              <ul className="mt-1 space-y-1.5 text-[12.5px] leading-snug text-ink">
                {rec.actions.map((a, i) => (
                  <li key={i}>→ {a}</li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  icon={<ListPlus size={13} />}
                  onClick={() =>
                    openTask({
                      title: `${rec.verdict[0].toUpperCase() + rec.verdict.slice(1)} ${rec.campaign_name}: ${rec.actions[0].replace(/\.$/, '').slice(0, 90)}`,
                      description: rec.actions.join(' '),
                      campaign_id: campaignId,
                      owner_id: rec.owner_id,
                      priority: rec.verdict === 'stop' || rec.verdict === 'change' ? 'high' : 'medium',
                      evidence: `As of ${asOf}: ${rec.reasons.join(' ')}`,
                      source: 'recommendation',
                      due_in_days: 5,
                    })
                  }
                >
                  Create task
                </Button>
                <Button
                  size="sm"
                  icon={<Scale size={13} />}
                  onClick={() => {
                    mutate((d) => logDecision(d, { campaign_id: campaignId, action: rec.verdict, rationale: rec.headline, evidence: rec.reasons.join(' '), source: 'recommendation' }));
                    toast(`Decision logged: ${rec.verdict} ${rec.campaign_name}`);
                  }}
                >
                  Log this decision
                </Button>
              </div>
            </Card>
          )}

          <Card
            title="Tasks for this campaign"
            actions={
              <Button size="sm" icon={<Plus size={13} />} onClick={() => openTask({ campaign_id: campaignId, owner_id: row.owner_id })}>
                Add
              </Button>
            }
          >
            {tasks.length === 0 ? (
              <p className="text-[12.5px] text-ink-2">No tasks yet.</p>
            ) : (
              <ul className="space-y-2">
                {tasks.map((t) => (
                  <li key={t.task_id} className="cursor-pointer rounded-lg border border-hair p-2 hover:border-brand-300" onClick={() => openTask({ ...t })}>
                    <div className="text-[12.5px] font-medium leading-snug">{t.title}</div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-ink-2">
                      <StatusBadge status={t.status} />
                      <PriorityBadge priority={t.priority} />
                      {t.owner_name ?? 'Unassigned'} · due {fmtDate(t.due_date, false)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <SettingsCard key={`${campaignId}-${version}`} record={record} team={team} />
        </div>
      </div>

      <Card
        pad={false}
        title="Daily activity log"
        subtitle="The source records behind every chart. Edit or add a day and the funnel, costs, verdicts and copilot answers all update."
        actions={
          <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={startAdd}>
            Log a day
          </Button>
        }
      >
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th">Date</th>
                {NUM_FIELDS.map(([f, l]) => (
                  <th key={f as string} className="th text-right">
                    {l}
                  </th>
                ))}
                <th className="th">Source</th>
                <th className="th" />
              </tr>
            </thead>
            <tbody>
              {adding && (
                <tr className="bg-brand-50/40">
                  {editorCells}
                  <td className="td text-[12px] text-ink-2">manual entry</td>
                  <td className="td whitespace-nowrap text-right">
                    <Button size="sm" variant="primary" icon={<Check size={13} />} onClick={() => save()}>
                      Save
                    </Button>{' '}
                    <Button size="sm" variant="ghost" icon={<X size={13} />} onClick={() => setAdding(false)} aria-label="Cancel" />
                  </td>
                </tr>
              )}
              {(showAll ? daily : daily.slice(0, 12)).map((d) =>
                editingId === d.activity_id ? (
                  <tr key={d.activity_id} className="bg-brand-50/40">
                    {editorCells}
                    <td className="td text-[12px] text-ink-2">{d.platform}</td>
                    <td className="td whitespace-nowrap text-right">
                      <Button size="sm" variant="primary" icon={<Check size={13} />} onClick={() => save(d.activity_id)}>
                        Save
                      </Button>{' '}
                      <Button size="sm" variant="ghost" icon={<X size={13} />} onClick={() => setEditingId(null)} aria-label="Cancel" />
                    </td>
                  </tr>
                ) : (
                  <tr key={d.activity_id} className={cx('group', d.activity_date > asOf && 'opacity-45')} title={d.activity_date > asOf ? 'After the as-of date: excluded from the current snapshot' : undefined}>
                    <td className="td whitespace-nowrap">
                      {fmtDate(d.activity_date)} {d.origin === 'app' && <span className="ml-1 rounded bg-brand-50 px-1 text-[10px] font-semibold text-brand-700">added</span>}
                    </td>
                    {NUM_FIELDS.map(([f]) => (
                      <td key={f as string} className={cx('td num', f === 'marketing_spend_inr' && (d[f] as number) < 0 && 'text-critical-text')}>
                        {f === 'marketing_spend_inr' ? fmtInr(d[f] as number) : fmtInt(d[f] as number)}
                      </td>
                    ))}
                    <td className="td text-[12px] text-ink-2">{d.platform}</td>
                    <td className="td whitespace-nowrap text-right">
                      <button className="rounded p-1 text-ink-3 hover:bg-[#eff0f2] hover:text-ink" aria-label="Edit row" onClick={() => startEdit(d)}>
                        <Pencil size={13} />
                      </button>
                      <button
                        className="rounded p-1 text-ink-3 hover:bg-critical-bg hover:text-critical-text"
                        aria-label="Delete row"
                        onClick={() => {
                          if (!window.confirm(`Delete the ${fmtDate(d.activity_date)} record?`)) return;
                          mutate((x2) => deleteDaily(x2, d.activity_id));
                          toast('Daily record deleted. All analytics recalculated.');
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  </tr>
                ),
              )}
              {daily.length === 0 && !adding && (
                <tr>
                  <td className="td text-ink-2" colSpan={9}>
                    No activity logged yet. Use “Log a day” to add the first record.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {daily.length > 12 && (
          <button className="w-full border-t border-hair py-2 text-[12px] font-medium text-ink-2 hover:text-ink" onClick={() => setShowAll((s) => !s)}>
            {showAll ? 'Show the latest 12 days' : `Show all ${daily.length} days`}
          </button>
        )}
      </Card>
    </div>
  );
}

function Mini({ label, value, sub, bad }: { label: string; value: string; sub?: string; bad?: boolean }) {
  return (
    <div className="card p-3">
      <div className="truncate text-[11.5px] font-medium text-ink-2">{label}</div>
      <div className={cx('mt-0.5 text-[20px] font-semibold leading-tight tracking-tight', bad && 'text-critical-text')}>{value}</div>
      {sub && <div className="mt-0.5 truncate text-[11px] text-ink-3">{sub}</div>}
    </div>
  );
}

function SettingsCard({ record, team }: { record: ReturnType<typeof listCampaigns>[number]; team: ReturnType<typeof listTeam> }) {
  const { mutate, toast } = useWorkspace();
  const [f, setF] = useState({
    campaign_name: record.campaign_name,
    channel: record.channel ?? '',
    target_audience: record.target_audience ?? '',
    objective: record.objective ?? '',
    owner_id: record.owner_id ?? '',
    budget_cap_inr: record.budget_cap_inr == null ? '' : String(record.budget_cap_inr),
    notes: record.notes ?? '',
  });
  const dirty =
    f.campaign_name !== record.campaign_name ||
    f.channel !== (record.channel ?? '') ||
    f.target_audience !== (record.target_audience ?? '') ||
    f.objective !== (record.objective ?? '') ||
    f.owner_id !== (record.owner_id ?? '') ||
    f.budget_cap_inr !== (record.budget_cap_inr == null ? '' : String(record.budget_cap_inr)) ||
    f.notes !== (record.notes ?? '');
  return (
    <Card title="Campaign settings" subtitle="Owner, budget cap and notes are management fields kept by this tool.">
      <div className="grid grid-cols-2 gap-2.5">
        <Field label="Name" className="col-span-2">
          <input className="input" value={f.campaign_name} onChange={(e) => setF({ ...f, campaign_name: e.target.value })} />
        </Field>
        <Field label="Owner">
          <select className="input" value={f.owner_id} onChange={(e) => setF({ ...f, owner_id: e.target.value })}>
            <option value="">Unassigned</option>
            {team.map((t) => (
              <option key={t.owner_id} value={t.owner_id}>
                {t.owner_name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Budget cap (₹)">
          <input className="input" inputMode="numeric" value={f.budget_cap_inr} onChange={(e) => setF({ ...f, budget_cap_inr: e.target.value.replace(/[^\d]/g, '') })} placeholder="none" />
        </Field>
        <Field label="Channel" className="col-span-2">
          <input className="input" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })} />
        </Field>
        <Field label="Target audience" className="col-span-2">
          <textarea className="input min-h-[44px]" value={f.target_audience} onChange={(e) => setF({ ...f, target_audience: e.target.value })} />
        </Field>
        <Field label="Notes" className="col-span-2">
          <textarea className="input min-h-[44px]" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Decisions, context, vendor details…" />
        </Field>
      </div>
      <div className="mt-3 flex justify-end">
        <Button
          variant="primary"
          size="sm"
          disabled={!dirty}
          onClick={() => {
            try {
              mutate((d) => updateCampaign(d, record.campaign_id, { ...f, owner_id: f.owner_id || null, budget_cap_inr: f.budget_cap_inr === '' ? null : Number(f.budget_cap_inr) }));
              toast('Campaign saved');
            } catch (e) {
              toast(e instanceof Error ? e.message : String(e), 'error');
            }
          }}
        >
          Save settings
        </Button>
      </div>
    </Card>
  );
}
