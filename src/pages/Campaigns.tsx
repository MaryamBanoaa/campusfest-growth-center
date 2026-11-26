import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Sparkles } from 'lucide-react';
import { useData, useWorkspace } from '../state';
import { getCampaignFunnel, getEngagementSignals, getKpis, getNurtureStats, getPeriodDrivers, type CampaignRow } from '../data/metrics';
import { findBottleneck, getPortfolio, getRecommendations } from '../data/insights';
import { createCampaign, listTeam } from '../data/mutations';
import { fmtDate, fmtInr, fmtInt, fmtNum, fmtPct, fmtPp, fmtSigned } from '../data/format';
import { Button, Card, Field, InfoTip, Modal, StatusBadge, VerdictBadge, cx } from '../ui/kit';
import { BarList, ChartFrame, Dumbbell, heatColor } from '../ui/charts';
import { METRIC_HELP } from '../data/catalog';
import { CampaignDetail } from './CampaignDetail';

type SortKey = keyof CampaignRow;

export function Campaigns({ campaignId }: { campaignId: string | null }) {
  if (campaignId) return <CampaignDetail campaignId={campaignId} />;
  return <CampaignList />;
}

function CampaignList() {
  const { asOf, navigate, askCopilot } = useWorkspace();
  const rows = useData((db) => getCampaignFunnel(db));
  const k = useData((db) => getKpis(db));
  const recs = useData((db) => getRecommendations(db));
  const [win, setWin] = useState(7);
  const drivers = useData((db) => getPeriodDrivers(db, null, win), [win]);
  const nurture = useData((db) => getNurtureStats(db));
  const signals = useData((db) => getEngagementSignals(db));
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'verified_attendees', dir: -1 });
  const [adding, setAdding] = useState(false);

  const pre = k.phase === 'pre_event';
  const pf = useMemo(() => getPortfolio(rows, !pre), [rows, pre]);
  const verdict = (id: string) => recs.items.find((r) => r.campaign_id === id);
  const sorted = useMemo(() => {
    const key = pre && sort.key === 'verified_attendees' ? 'confirmed' : sort.key;
    return [...rows].sort((a, b) => {
      const av = a[key] as any;
      const bv = b[key] as any;
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      return (av > bv ? 1 : av < bv ? -1 : 0) * sort.dir;
    });
  }, [rows, sort, pre]);
  const total = (key: keyof CampaignRow) => rows.reduce((s, r) => s + ((r[key] as number) ?? 0), 0);

  const Th = ({ k: key, children, help, left }: { k: SortKey; children: React.ReactNode; help?: string; left?: boolean }) => (
    <th className={cx('th cursor-pointer select-none hover:text-ink', !left && 'text-right')} onClick={() => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : -1 }))}>
      <span className={cx('inline-flex items-center gap-1', !left && 'justify-end')}>
        {children}
        {help && <InfoTip text={help} />}
        {sort.key === key && (sort.dir === -1 ? <ArrowDown size={11} /> : <ArrowUp size={11} />)}
      </span>
    </th>
  );

  const stageCols: Array<{ key: keyof CampaignRow; label: string; bench: number | null; digits?: number }> = [
    { key: 'ctr', label: 'Impr. → click', bench: ratioOf(total('clicks'), total('impressions')), digits: 2 },
    { key: 'click_to_session', label: 'Click → session', bench: ratioOf(total('landing_sessions'), total('clicks')) },
    { key: 'session_to_identified', label: 'Session → identified', bench: pf.session_to_identified },
    { key: 'identified_to_registered', label: 'Identified → reg.', bench: pf.identified_to_registered },
    { key: 'registered_to_confirmed', label: 'Reg. → confirmed', bench: pf.registered_to_confirmed },
    { key: 'confirmed_to_attended', label: 'Confirmed → attended', bench: pf.confirmed_to_attended },
    { key: 'programme_download_rate', label: 'Programme dl.', bench: pf.programme_download_rate },
  ];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[19px] font-semibold tracking-tight">Campaigns</h1>
          <p className="text-[12.5px] text-ink-2">
            Which campaigns are working, which are not, and where each one loses people. As of {fmtDate(asOf)}. Attribution = the registration’s recorded acquisition source.
          </p>
        </div>
        <div className="flex gap-2">
          <Button icon={<Sparkles size={14} />} onClick={() => askCopilot('Compare all campaigns as of the current date. Which are performing well, which are underperforming, and what is the single biggest bottleneck in each?')}>
            Ask copilot to compare
          </Button>
          <Button variant="primary" icon={<Plus size={14} />} onClick={() => setAdding(true)}>
            New campaign
          </Button>
        </div>
      </div>

      <Card pad={false} title="Campaign performance" subtitle={pre ? 'Gates have not opened: attendance columns are empty and quality is judged on intent proxies.' : 'Sorted by verified attendees. Click a column to re-sort, a row to open the campaign.'}>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <Th k="campaign_name" left>
                  Campaign
                </Th>
                <th className="th">Verdict</th>
                <Th k="spend_inr">Spend</Th>
                <Th k="landing_sessions">Sessions</Th>
                <Th k="identified_people">Identified</Th>
                <Th k="registrations">Registered</Th>
                <Th k="confirmed">Confirmed</Th>
                <Th k="verified_attendees">Attended</Th>
                <Th k="show_rate" help={METRIC_HELP.show_rate}>
                  Show rate
                </Th>
                <Th k="cost_per_registration_inr">₹ / reg.</Th>
                <Th k={pre ? 'cost_per_confirmed_inr' : 'cost_per_verified_attendee_inr'} help={pre ? METRIC_HELP.cost_per_confirmed : METRIC_HELP.cost_per_verified_attendee}>
                  {pre ? '₹ / confirmed' : '₹ / attendee'}
                </Th>
                <Th k="efficiency_index" help={METRIC_HELP.efficiency_index}>
                  Efficiency
                </Th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((r) => {
                const v = verdict(r.campaign_id);
                return (
                  <tr key={r.campaign_id} className="cursor-pointer hover:bg-[#f7f8f9]" onClick={() => navigate(`/campaigns/${r.campaign_id}`)}>
                    <td className="td whitespace-nowrap">
                      <div className="font-medium">{r.campaign_name}</div>
                      <div className="flex items-center gap-1.5 text-[11px] text-ink-3">
                        {r.campaign_id} · {r.owner_name ?? 'unassigned'} {r.status !== 'active' && <StatusBadge status={r.status} />}
                      </div>
                    </td>
                    <td className="td">{v && <VerdictBadge verdict={v.verdict} />}</td>
                    <td className="td num">{fmtInr(r.spend_inr)}</td>
                    <td className="td num">{fmtInt(r.landing_sessions)}</td>
                    <td className="td num">{fmtInt(r.identified_people)}</td>
                    <td className="td num">{fmtInt(r.registrations)}</td>
                    <td className="td num">{fmtInt(r.confirmed)}</td>
                    <td className="td num font-semibold">{pre ? '—' : fmtInt(r.verified_attendees)}</td>
                    <td className="td num" style={{ background: heatColor(r.show_rate != null && pf.show_rate ? r.show_rate / pf.show_rate : null) }}>
                      {fmtPct(r.show_rate)}
                    </td>
                    <td className="td num">{fmtInr(r.cost_per_registration_inr)}</td>
                    <td className="td num font-semibold">{fmtInr(pre ? r.cost_per_confirmed_inr : r.cost_per_verified_attendee_inr)}</td>
                    <td className="td num">{v?.efficiency_index == null ? '—' : `${v.efficiency_index.toFixed(2)}×`}</td>
                  </tr>
                );
              })}
              <tr className="bg-[#fafafa] font-semibold">
                <td className="td">Portfolio</td>
                <td className="td" />
                <td className="td num">{fmtInr(total('spend_inr'))}</td>
                <td className="td num">{fmtInt(total('landing_sessions'))}</td>
                <td className="td num">{fmtInt(total('identified_people'))}</td>
                <td className="td num">{fmtInt(total('registrations'))}</td>
                <td className="td num">{fmtInt(total('confirmed'))}</td>
                <td className="td num">{pre ? '—' : fmtInt(total('verified_attendees'))}</td>
                <td className="td num">{fmtPct(pf.show_rate)}</td>
                <td className="td num">{fmtInr(pf.cost_per_registration)}</td>
                <td className="td num">{fmtInr(pre ? pf.cost_per_confirmed : pf.cost_per_attendee)}</td>
                <td className="td num">1.00×</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="px-4 py-2.5 text-[11px] text-ink-3">
          {pre
            ? 'Campaign rows cover people acquired through a campaign.'
            : `Campaign rows cover registered attendees only. ${fmtInt(k.walk_in_visitors)} walk-ins have no campaign, which is why the portfolio shows ${fmtInt(total('verified_attendees'))} attendees against ${fmtInt(k.verified_external_visitors)} verified visitors overall.`}
        </p>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title={`Share of spend vs share of ${pre ? 'confirmed registrations' : 'verified attendees'}`} subtitle="A campaign that ends to the right of where it starts delivers more than its share of budget.">
          <ChartFrame
            table={{
              columns: ['Campaign', 'Share of spend', pre ? 'Share of confirmed' : 'Share of attendees'],
              rows: rows.map((r) => [r.campaign_name, fmtPct(r.share_of_spend), fmtPct(pre ? ratioOf(r.confirmed, pf.confirmed) : r.share_of_attendees)]),
            }}
          >
            <Dumbbell
              fromLabel="Share of spend"
              toLabel={pre ? 'Share of confirmed' : 'Share of attendees'}
              format={(n) => fmtPct(n, 0)}
              rows={[...rows]
                .sort((a, b) => (b.share_of_spend ?? 0) - (a.share_of_spend ?? 0))
                .map((r) => ({ key: r.campaign_id, label: r.campaign_name, from: r.share_of_spend, to: pre ? ratioOf(r.confirmed, pf.confirmed) : r.share_of_attendees, onClick: () => navigate(`/campaigns/${r.campaign_id}`) }))}
            />
          </ChartFrame>
        </Card>
        <Card title={pre ? 'Cost per confirmed registration' : 'Cost per verified attendee'} subtitle="Lower is better. The marker is the blended portfolio cost.">
          <ChartFrame table={{ columns: ['Campaign', pre ? '₹ per confirmed' : '₹ per attendee'], rows: rows.map((r) => [r.campaign_name, fmtInr(pre ? r.cost_per_confirmed_inr : r.cost_per_verified_attendee_inr)]) }}>
            <BarList
              format={(n) => fmtInr(n)}
              benchmark={pre ? pf.cost_per_confirmed : pf.cost_per_attendee}
              benchmarkLabel="Blended"
              rows={[...rows]
                .filter((r) => (pre ? r.cost_per_confirmed_inr : r.cost_per_verified_attendee_inr) != null)
                .sort((a, b) => ((pre ? a.cost_per_confirmed_inr : a.cost_per_verified_attendee_inr) ?? 0) - ((pre ? b.cost_per_confirmed_inr : b.cost_per_verified_attendee_inr) ?? 0))
                .map((r) => {
                  const v = (pre ? r.cost_per_confirmed_inr : r.cost_per_verified_attendee_inr) as number;
                  const bench = (pre ? pf.cost_per_confirmed : pf.cost_per_attendee) ?? v;
                  return { key: r.campaign_id, label: r.campaign_name, value: v, emphasis: v > bench * 1.5 ? ('bad' as const) : ('accent' as const), onClick: () => navigate(`/campaigns/${r.campaign_id}`) };
                })}
            />
          </ChartFrame>
        </Card>
      </div>

      <Card
        pad={false}
        title="Where each campaign loses people"
        subtitle="Stage conversion rates. Blue = better than the portfolio rate, red = worse, grey = about the same. The outlined cell is the campaign’s bottleneck: the controllable stage where matching the portfolio would add the most."
      >
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th">Campaign</th>
                {stageCols.map((c) => (
                  <th key={c.key} className="th !px-2 text-right">
                    {c.label}
                  </th>
                ))}
                <th className="th">If bottleneck fixed</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const b = findBottleneck(r, pf, !pre);
                return (
                  <tr key={r.campaign_id} className="cursor-pointer" onClick={() => navigate(`/campaigns/${r.campaign_id}`)}>
                    <td className="td whitespace-nowrap font-medium">{r.campaign_name}</td>
                    {stageCols.map((c) => {
                      const v = r[c.key] as number | null;
                      const isB = b?.stage === c.key;
                      return (
                        <td key={c.key} className={cx('td num', isB && 'outline outline-2 -outline-offset-2 outline-ink')} style={{ background: heatColor(v != null && c.bench ? v / c.bench : null) }} title={c.bench != null ? `Portfolio ${fmtPct(c.bench, c.digits ?? 1)}` : undefined}>
                          {fmtPct(v, c.digits ?? 1)}
                        </td>
                      );
                    })}
                    <td className="td whitespace-nowrap text-[12px] text-ink-2">{b ? `≈ +${fmtInt(b.upside)} ${b.upside_unit === 'verified attendees' ? 'attendees' : 'confirmed'}` : 'none'}</td>
                  </tr>
                );
              })}
              <tr className="bg-[#fafafa] font-semibold">
                <td className="td">Portfolio</td>
                {stageCols.map((c) => (
                  <td key={c.key} className="td num">
                    {fmtPct(c.bench, c.digits ?? 1)}
                  </td>
                ))}
                <td className="td" />
              </tr>
            </tbody>
          </table>
        </div>
        <p className="px-4 py-2.5 text-[11px] text-ink-3">
          The first two columns are anonymous event ratios and vary naturally by channel, so they are shown for context but never picked as the bottleneck. “Programme downloads” is the share of registrants who downloaded the programme: the best pre-event
          proxy for intent in this dataset.
        </p>
      </Card>

      <Card
        pad={false}
        title="What is driving the change in registrations"
        subtitle={`${fmtDate(drivers.current[0], false)}–${fmtDate(drivers.current[1], false)} against ${fmtDate(drivers.previous[0], false)}–${fmtDate(drivers.previous[1], false)}${drivers.anchored_to_registration_close ? ' (the last two periods before gates opened, since registration has closed)' : ''}. The change is split into a traffic effect and a conversion effect.`}
        actions={
          <div className="flex gap-1">
            {[7, 14, 28].map((w) => (
              <button key={w} className={cx('chip', win === w && 'chip-active')} onClick={() => setWin(w)}>
                {w} days
              </button>
            ))}
          </div>
        }
      >
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th">Campaign</th>
                <th className="th text-right">Registrations (this period)</th>
                <th className="th text-right">Previous</th>
                <th className="th text-right">Change</th>
                <th className="th text-right">
                  <span className="inline-flex items-center gap-1">
                    From traffic <InfoTip text="(sessions this period − sessions previous period) × previous sessions → registration rate." />
                  </span>
                </th>
                <th className="th text-right">
                  <span className="inline-flex items-center gap-1">
                    From conversion <InfoTip text="The remainder: the change explained by a different sessions → registration rate on this period's traffic." />
                  </span>
                </th>
                <th className="th text-right">Sessions</th>
                <th className="th text-right">Session → reg.</th>
                <th className="th text-right">Spend</th>
              </tr>
            </thead>
            <tbody>
              {[...drivers.rows]
                .sort((a, b) => Math.abs(b.delta_regs) - Math.abs(a.delta_regs))
                .map((d) => (
                  <tr key={d.campaign_id}>
                    <td className="td font-medium">{d.campaign_name}</td>
                    <td className="td num">{fmtInt(d.regs_current)}</td>
                    <td className="td num text-ink-2">{fmtInt(d.regs_previous)}</td>
                    <td className={cx('td num font-semibold', d.delta_regs < 0 ? 'text-critical-text' : d.delta_regs > 0 ? 'text-good-text' : '')}>{fmtSigned(d.delta_regs)}</td>
                    <td className="td num">{fmtSigned(d.traffic_effect)}</td>
                    <td className="td num">{fmtSigned(d.conversion_effect)}</td>
                    <td className="td num text-ink-2">
                      {fmtInt(d.sessions_current)} <span className="text-ink-3">vs {fmtInt(d.sessions_previous)}</span>
                    </td>
                    <td className="td num text-ink-2">
                      {fmtPct(d.conv_current)} <span className="text-ink-3">vs {fmtPct(d.conv_previous)}</span>
                    </td>
                    <td className="td num text-ink-2">{fmtInr(d.spend_current)}</td>
                  </tr>
                ))}
              <tr className="bg-[#fafafa] font-semibold">
                <td className="td">All campaigns</td>
                <td className="td num">{fmtInt(drivers.total.regs_current)}</td>
                <td className="td num">{fmtInt(drivers.total.regs_previous)}</td>
                <td className="td num">{fmtSigned(drivers.total.delta_regs)}</td>
                <td className="td num">{fmtSigned(drivers.rows.reduce((s, d) => s + d.traffic_effect, 0))}</td>
                <td className="td num">{fmtSigned(drivers.rows.reduce((s, d) => s + d.conversion_effect, 0))}</td>
                <td className="td num">{fmtInt(drivers.total.sessions_current)}</td>
                <td className="td num">{fmtPct(drivers.total.conv_current)}</td>
                <td className="td num">{fmtInr(drivers.total.spend_current)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="px-4 py-2.5 text-[11px] text-ink-3">Sessions are anonymous and registrations are people, so the split is an accounting decomposition of the observed change, not a causal estimate.</p>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card pad={false} title="Do engagement signals predict attendance?" subtitle="Show rate of registrants with and without each signal. Association only: the dataset contains no experiment.">
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Signal</th>
                  <th className="th text-right">Registrants with it</th>
                  <th className="th text-right">Show rate with</th>
                  <th className="th text-right">Without</th>
                  <th className="th text-right">Difference</th>
                </tr>
              </thead>
              <tbody>
                {signals.map((s) => (
                  <tr key={s.signal}>
                    <td className="td">{s.label}</td>
                    <td className="td num">{fmtInt(s.with_signal_registrations)}</td>
                    <td className="td num">{fmtPct(s.with_signal_show_rate)}</td>
                    <td className="td num">{fmtPct(s.without_signal_show_rate)}</td>
                    <td className="td num font-semibold" style={{ background: heatColor(s.lift_pp == null ? null : 1 + s.lift_pp / 25) }}>
                      {pre ? '—' : fmtPp(s.lift_pp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="px-4 py-2.5 text-[11px] text-ink-3">
            {pre
              ? 'Attendance is not observable yet, so no differences are shown.'
              : 'Email opens and clicks show no difference in attendance. The programme-download gap is mostly campaign mix: inside a single campaign it shrinks to a few points.'}
          </p>
        </Card>
        <Card pad={false} title="Nurture email by campaign" subtitle="People emailed, and how they responded. Opt-outs are the cost of over-contacting.">
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Campaign</th>
                  <th className="th text-right">Emailed</th>
                  <th className="th text-right">Opened</th>
                  <th className="th text-right">Clicked</th>
                  <th className="th text-right">Opted out</th>
                  <th className="th text-right">Later registered</th>
                </tr>
              </thead>
              <tbody>
                {nurture.map((n) => (
                  <tr key={n.campaign_id}>
                    <td className="td">{n.campaign_name}</td>
                    <td className="td num">{fmtInt(n.emailed_people)}</td>
                    <td className="td num">{fmtPct(n.open_rate, 0)}</td>
                    <td className="td num">{fmtPct(n.click_rate, 0)}</td>
                    <td className="td num font-semibold" style={{ background: heatColor(n.opt_out_rate == null ? null : 0.16 / Math.max(0.01, n.opt_out_rate), true) }}>
                      {fmtPct(n.opt_out_rate, 0)}
                    </td>
                    <td className="td num">{fmtPct(ratioOf(n.emailed_then_registered, n.emailed_people), 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="px-4 py-2.5 text-[11px] text-ink-3">“Later registered” is the share of emailed people who hold a registration as of the date. It does not show the email caused the registration.</p>
        </Card>
      </div>

      {adding && <NewCampaignModal onClose={() => setAdding(false)} />}
      <span className="hidden">{fmtNum(0)}</span>
    </div>
  );
}

const ratioOf = (a: number | null | undefined, b: number | null | undefined) => (a == null || !b ? null : a / b);

function NewCampaignModal({ onClose }: { onClose: () => void }) {
  const { db, mutate, toast, navigate } = useWorkspace();
  const team = useMemo(() => listTeam(db), [db]);
  const [f, setF] = useState({ campaign_name: '', channel: '', target_audience: '', objective: '', owner_id: '', status: 'planned', budget_cap_inr: '' });
  const [error, setError] = useState<string | null>(null);
  return (
    <Modal
      open
      onClose={onClose}
      title="New campaign"
      subtitle="Creates a campaign you can log daily activity against. It appears in every table and in the copilot’s data immediately."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              try {
                const c = mutate((d) => createCampaign(d, { ...f, owner_id: f.owner_id || null, budget_cap_inr: f.budget_cap_inr ? Number(f.budget_cap_inr) : null }));
                toast(`Campaign ${c.campaign_id} created`);
                onClose();
                navigate(`/campaigns/${c.campaign_id}`);
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e));
              }
            }}
          >
            Create campaign
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name" className="col-span-2">
          <input autoFocus className="input" value={f.campaign_name} onChange={(e) => setF({ ...f, campaign_name: e.target.value })} placeholder="e.g. College Cup pilot" />
        </Field>
        <Field label="Channel">
          <input className="input" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })} placeholder="e.g. college_partners" />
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
        <Field label="Target audience" className="col-span-2">
          <input className="input" value={f.target_audience} onChange={(e) => setF({ ...f, target_audience: e.target.value })} />
        </Field>
        <Field label="Objective" className="col-span-2">
          <input className="input" value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })} />
        </Field>
        <Field label="Status">
          <select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            {['planned', 'active', 'paused'].map((s) => (
              <option key={s} value={s}>
                {s[0].toUpperCase() + s.slice(1)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Budget cap (₹)" hint="Optional spend limit for this campaign">
          <input className="input" inputMode="numeric" value={f.budget_cap_inr} onChange={(e) => setF({ ...f, budget_cap_inr: e.target.value.replace(/[^\d]/g, '') })} />
        </Field>
      </div>
      {error && <p className="mt-3 rounded-lg bg-critical-bg px-3 py-2 text-[12.5px] text-critical-text">{error}</p>}
    </Modal>
  );
}
