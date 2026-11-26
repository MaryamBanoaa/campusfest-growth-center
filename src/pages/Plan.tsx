import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, ListPlus, Pencil, RotateCcw, Sparkles } from 'lucide-react';
import { useWorkspace } from '../state';
import { BETS, CITY, NEXT_EDITION, PERSON_WEEK_COST_INR, REJECTED_IDEAS, betContributions, betScore, computePlan, defaultScenario, getScenario, measure, saveCustomScenario, type PlanResult, type PlanScenario } from '../data/plan';
import { getRecommendations } from '../data/insights';
import { listTasks, listTeam } from '../data/mutations';
import { nowIst } from '../data/ingest';
import { fmtDate, fmtInr, fmtInrCompact, fmtInt, fmtNum, fmtPct } from '../data/format';
import { Badge, BasisTag, Button, Card, Field, InfoTip, Modal, SectionTitle, StatusBadge, Tabs, VerdictBadge, cx } from '../ui/kit';
import { useTaskEditor } from '../ui/TaskModal';

type Kind = 'base' | 'stretch' | 'custom';

const STANCE: Record<string, { label: string; tone: 'good' | 'brand' | 'warn' | 'critical' | 'neutral' }> = {
  double_down: { label: 'Double down', tone: 'good' },
  invest: { label: 'Invest in stages', tone: 'brand' },
  test: { label: 'Test first', tone: 'warn' },
  deprioritize: { label: 'Deprioritise', tone: 'neutral' },
  reject: { label: 'Reject', tone: 'critical' },
};

export function PlanPage() {
  const { db, version, mutate, toast, askCopilot } = useWorkspace();
  const [kind, setKind] = useState<Kind>('base');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const m = useMemo(() => measure(db), [db, version]);
  const base = useMemo(() => computePlan(defaultScenario('base'), m), [m]);
  const stretch = useMemo(() => computePlan(defaultScenario('stretch'), m), [m]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const custom = useMemo(() => getScenario(db, 'custom'), [db, version]);
  const customRes = useMemo(() => computePlan(custom, m), [custom, m]);
  const res = kind === 'base' ? base : kind === 'stretch' ? stretch : customRes;
  const editable = kind === 'custom';

  const setCustom = (patch: Partial<PlanScenario>) => mutate((d) => saveCustomScenario(d, { ...custom, ...patch }));
  const setChannel = (id: string, patch: Record<string, number | null>) => setCustom({ channels: custom.channels.map((c) => (c.id === id ? { ...c, ...patch } : c)) });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[19px] font-semibold tracking-tight">Plan &amp; Bets · {NEXT_EDITION.name}</h1>
          <p className="max-w-3xl text-[12.5px] text-ink-2">
            The growth model for the next edition ({fmtDate(NEXT_EDITION.startDate, false)}–{fmtDate(NEXT_EDITION.endDate)}). Conversion and cost rates are <b>measured live</b> from the 2025 records in this workspace; volumes come from capacity-backed
            drivers you can edit. Change the source data and this plan moves with it.
          </p>
        </div>
        <Button icon={<Sparkles size={14} />} onClick={() => askCopilot('Stress-test the 2027 base plan: which assumptions are measured from our data and which are not, and which single assumption would hurt the attendee target most if it is wrong?')}>
          Stress-test with copilot
        </Button>
      </div>

      <Card title={`Why ${CITY.name}`} subtitle="Sourced facts; links and quotes are in the README.">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Fact big={fmtInt(CITY.colleges)} label="colleges in Bengaluru Urban district" note={`Highest in India. Next: ${CITY.nextDistricts.map((d) => `${d.name} ${d.colleges}`).join(', ')}. AISHE 2023-24.`} basis="sourced" />
          <Fact big={`≈ ${fmtNum(CITY.estimatedStudents / 100000, 1)} lakh`} label="college students (estimate)" note={`${fmtInt(CITY.colleges)} colleges × ${CITY.avgEnrolmentPerCollegeKarnataka} average enrolment per Karnataka college. AISHE publishes no district enrolment, so this is our estimate.`} basis="estimate" />
          <Fact big="No flagship" label="multi-college festival" note={`Largest local claim is about ${fmtInt(CITY.largestLocalFestClaim)} footfall (BMSCE Utsav 2022); IIT flagships in Mumbai, Delhi and Chennai claim ${CITY.iitFlagshipClaims}. All organiser claims.`} basis="sourced" />
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs<Kind>
          value={kind}
          onChange={setKind}
          tabs={[
            { id: 'base', label: 'Base case' },
            { id: 'stretch', label: 'Stretch' },
            { id: 'custom', label: 'Custom (editable)' },
          ]}
        />
        {editable && (
          <Button
            size="sm"
            variant="ghost"
            icon={<RotateCcw size={13} />}
            onClick={() => {
              mutate((d) => saveCustomScenario(d, { ...defaultScenario('base') }));
              toast('Custom scenario reset to the base case');
            }}
          >
            Reset to base
          </Button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <Head label="Verified attendees" value={fmtInt(res.attendees)} sub={`${fmtNum(res.multiple_of_2025 ?? 0, 1)}× the ${fmtInt(m.total_visitors)} of 2025`} hero />
        <Head label="Registrations needed" value={fmtInt(res.registrations)} sub={`${fmtNum(res.registrations / Math.max(1, m.total_registrations), 1)}× 2025`} />
        <Head label="Show rate" value={fmtPct(res.show_rate_final)} sub={`2025: ${fmtPct(m.show_rate)} · mix alone ${fmtPct(res.show_rate_channel_mix)}`} />
        <Head label="Growth budget" value={fmtInrCompact(res.total_cost)} sub={`2025 spend ${fmtInrCompact(m.total_spend)}`} />
        <Head label="Cost per attendee" value={fmtInr(res.cost_per_attendee)} sub={`2025: ${fmtInr(m.blended_cost_per_visitor)}`} />
        <Head label="Share of city students" value={fmtPct(res.share_of_city_students, 1)} sub={`of ≈ ${fmtNum(CITY.estimatedStudents / 100000, 1)} lakh (estimate)`} />
      </div>

      <Card title="Funnel: reach to verified attendees" subtitle="Reach is an estimate with a 30% overlap haircut between channels. Every later stage uses rates measured in the 2025 records.">
        <div className="flex flex-wrap items-stretch gap-1.5">
          {[
            { v: CITY.estimatedStudents, l: 'Addressable students', t: 'estimate' as const },
            { v: res.reach_unique_est, l: 'Reached (unique, est.)', t: 'assumption' as const, r: res.reach_unique_est / CITY.estimatedStudents },
            { v: res.identified, l: 'Identified leads', t: 'measured' as const, r: res.identified / Math.max(1, res.reach_unique_est) },
            { v: res.registrations, l: 'Registered', t: 'measured' as const, r: res.registrations / Math.max(1, res.identified) },
            { v: res.confirmed, l: 'Confirmed', t: 'measured' as const, r: res.confirmed / Math.max(1, res.registrations) },
            { v: res.registered_attendees, l: 'Attended (registered)', t: 'measured' as const, r: res.registered_attendees / Math.max(1, res.confirmed) },
            { v: res.attendees, l: `With walk-ins (+${fmtInt(res.walk_ins)})`, t: 'measured' as const },
          ].map((s, i) => (
            <div key={s.l} className="flex items-center gap-1.5">
              {i > 0 && (
                <div className="flex w-11 flex-col items-center text-[11px] text-ink-2">
                  <span className="font-semibold tabular-nums text-ink">{s.r != null ? fmtPct(s.r, s.r < 0.1 ? 1 : 0) : '+'}</span>
                  <ChevronRight size={13} />
                </div>
              )}
              <div className={cx('rounded-lg px-3 py-2', i === 6 ? 'bg-brand-50' : 'bg-[#f4f5f7]')}>
                <div className="text-[17px] font-semibold leading-tight tabular-nums">{fmtInt(s.v)}</div>
                <div className="text-[11.5px] text-ink-2">{s.l}</div>
              </div>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[11.5px] leading-snug text-ink-3">
          Identified → registered uses the measured {fmtPct(m.identified_to_registered)}; confirmed uses the measured {fmtPct(m.registered_to_confirmed)} plus the recovered share of the {fmtPct(m.unconfirmed_share)} that was never confirmed in 2025; walk-ins use the measured{' '}
          {fmtPct(res.walk_in_rate)} of registered attendees.
        </p>
      </Card>

      <Card pad={false} title="Channel plan" subtitle={editable ? 'Edit the drivers. Show rate and cost per registration stay tied to the measured 2025 rates unless you override them.' : 'Registrations = driver units × yield. Show rate and cost per registration are the measured 2025 rates of the analogue campaign.'}>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th">Channel and audience</th>
                <th className="th">Driver</th>
                <th className="th text-right">Registrations</th>
                <th className="th text-right">Show rate</th>
                <th className="th text-right">Attendees</th>
                <th className="th text-right">₹ / registration</th>
                <th className="th text-right">Cost</th>
                <th className="th text-right">₹ / attendee</th>
                <th className="th text-right">2025 actual</th>
              </tr>
            </thead>
            <tbody>
              {res.rows.map((r) => {
                const c = custom.channels.find((x) => x.id === r.id)!;
                return (
                  <tr key={r.id}>
                    <td className="td min-w-[230px]">
                      <div className="font-medium">{r.name}</div>
                      <div className="text-[11.5px] leading-snug text-ink-3">{r.audience}</div>
                    </td>
                    <td className="td min-w-[210px] text-[12px] text-ink-2">
                      {editable ? (
                        c.referralK != null ? (
                          <span className="inline-flex items-center gap-1">
                            k = <NumInput value={c.referralK} step={0.01} onChange={(v) => setChannel(c.id, { referralK: v })} w={62} />
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <NumInput value={c.units} onChange={(v) => setChannel(c.id, { units: v })} w={62} /> × <NumInput value={c.yieldPerUnit} onChange={(v) => setChannel(c.id, { yieldPerUnit: v })} w={62} />
                          </span>
                        )
                      ) : (
                        r.driver
                      )}
                      {r.cut_by_budget > 0 && <div className="text-[11px] font-medium text-critical-text">−{fmtInt(r.cut_by_budget)} cut by the budget cap</div>}
                    </td>
                    <td className="td num font-semibold">{fmtInt(r.registrations)}</td>
                    <td className="td num">
                      {editable ? <NumInput value={c.showRateOverride == null ? null : c.showRateOverride * 100} placeholder={(r.show_rate * 100).toFixed(1)} onChange={(v) => setChannel(c.id, { showRateOverride: v == null ? null : v / 100 })} w={58} suffix="%" /> : fmtPct(r.show_rate)}
                    </td>
                    <td className="td num font-semibold">{fmtInt(r.attendees_at_channel_rate)}</td>
                    <td className="td num">
                      {editable ? <NumInput value={c.costPerRegOverride ?? null} placeholder={r.cost_per_registration.toFixed(0)} onChange={(v) => setChannel(c.id, { costPerRegOverride: v })} w={58} /> : fmtInr(r.cost_per_registration, 0)}
                    </td>
                    <td className="td num">{fmtInr(r.cost)}</td>
                    <td className="td num">{fmtInr(r.cost_per_attendee)}</td>
                    <td className="td num text-ink-2">
                      {fmtInt(r.measured_2025_attendees)} <span className="text-ink-3">of {fmtInt(r.measured_2025_registrations)}</span>
                    </td>
                  </tr>
                );
              })}
              <tr className="bg-[#fafafa] font-semibold">
                <td className="td" colSpan={2}>
                  At channel show rates
                </td>
                <td className="td num">{fmtInt(res.registrations)}</td>
                <td className="td num">{fmtPct(res.show_rate_channel_mix)}</td>
                <td className="td num">{fmtInt(res.registrations * res.show_rate_channel_mix)}</td>
                <td className="td" />
                <td className="td num">{fmtInr(res.variable_cost)}</td>
                <td className="td" colSpan={2} />
              </tr>
              <tr>
                <td className="td" colSpan={2}>
                  <div className="font-medium">Show-Up Engine: recover measured leaks {res.reminder_lift_pp > 0 ? '+ reminder lift' : ''}</div>
                  <div className="text-[11.5px] leading-snug text-ink-3">
                    2025 lost {fmtNum(m.unconfirmed_leak_pp, 1)} pp to never-confirmed registrations and {fmtNum(m.gate_leak_pp, 1)} pp at the gate. Recovering {fmtPct(res.scenario.leakRecovery, 0)} of that
                    {res.reminder_lift_pp > 0 ? `, plus ${fmtNum(res.reminder_lift_pp, 1)} pp from RSVP and reminders` : ''}.
                  </div>
                </td>
                <td className="td" />
                <td className="td num">+{fmtNum(res.leak_recovery_pp + res.reminder_lift_pp, 1)} pp</td>
                <td className="td num font-semibold">+{fmtInt(res.registrations * (res.show_rate_final - res.show_rate_channel_mix))}</td>
                <td className="td" />
                <td className="td num">{fmtInr(res.fixed_cost)}</td>
                <td className="td" colSpan={2} />
              </tr>
              <tr>
                <td className="td" colSpan={2}>
                  <div className="font-medium">Walk-ins</div>
                  <div className="text-[11.5px] text-ink-3">{fmtPct(res.walk_in_rate)} of registered attendees, as measured in 2025. Not attributed to any campaign.</div>
                </td>
                <td className="td" colSpan={2} />
                <td className="td num font-semibold">+{fmtInt(res.walk_ins)}</td>
                <td className="td" colSpan={4} />
              </tr>
              <tr className="bg-brand-50/60 font-semibold">
                <td className="td" colSpan={2}>
                  Verified attendees
                </td>
                <td className="td num">{fmtInt(res.registrations)}</td>
                <td className="td num">{fmtPct(res.show_rate_final)}</td>
                <td className="td num text-[15px]">{fmtInt(res.attendees)}</td>
                <td className="td" />
                <td className="td num">{fmtInr(res.total_cost)}</td>
                <td className="td num">{fmtInr(res.cost_per_attendee)}</td>
                <td className="td num text-ink-2">{fmtInt(m.total_visitors)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        {res.notes.length > 0 && <p className="px-4 pt-2.5 text-[12px] font-medium text-warn-text">{res.notes.join(' ')}</p>}
        <p className="px-4 py-2.5 text-[11px] leading-snug text-ink-3">
          Measured: show rates, cost per registration (× {res.scenario.costUplift.toFixed(2)} scale-up uplift), leak sizes, walk-in rate. Assumptions: driver units and yields, k, the leak-recovery share, reach per unit, cost uplift. One registration per person is counted,
          so channels do not double count; peer channels do overlap in who they can reach, which is why base k is held at {fmtNum(defaultScenario('base').channels.find((c) => c.referralK != null)?.referralK ?? 0, 2)}.
        </p>
      </Card>

      {editable && (
        <Card title="Scenario assumptions" subtitle="Constraints a reviewer might change: budget, recovery, costs, venue and gates.">
          <div className="grid grid-cols-2 gap-x-5 gap-y-3 md:grid-cols-4">
            <Assume label="Budget cap (₹)" help="When set, registrations are cut from the most expensive attendees first until the plan fits.">
              <NumInput value={custom.budgetCapInr} placeholder="no cap" onChange={(v) => setCustom({ budgetCapInr: v })} w={120} />
            </Assume>
            <Assume label="Leak recovery (%)" help="Share of the two measured operational leaks (never-confirmed registrations, gate failures) that is recovered.">
              <NumInput value={custom.leakRecovery * 100} onChange={(v) => setCustom({ leakRecovery: Math.max(0, Math.min(1, (v ?? 0) / 100)) })} w={80} suffix="%" />
            </Assume>
            <Assume label="Reminder lift (pp)" help="Extra show-rate points from RSVP and reminders. Base gives this zero credit; the published evidence is mixed.">
              <NumInput value={custom.reminderLiftPp} step={0.5} onChange={(v) => setCustom({ reminderLiftPp: v ?? 0 })} w={80} />
            </Assume>
            <Assume label="Cost uplift (×)" help="Multiplier on the measured 2025 cost per registration to allow for scale and inflation.">
              <NumInput value={custom.costUplift} step={0.05} onChange={(v) => setCustom({ costUplift: v ?? 1 })} w={80} />
            </Assume>
            <Assume label="Fixed programme cost (₹)" help="Show-Up Engine tooling, WhatsApp messaging and gate desk: not per registration.">
              <NumInput value={custom.fixedCostInr} onChange={(v) => setCustom({ fixedCostInr: v ?? 0 })} w={120} />
            </Assume>
            <Assume label="Walk-in rate (%)" help="Leave empty to use the measured 2025 rate.">
              <NumInput value={custom.walkInRateOverride == null ? null : custom.walkInRateOverride * 100} placeholder={((m.walk_in_rate ?? 0) * 100).toFixed(1)} onChange={(v) => setCustom({ walkInRateOverride: v == null ? null : v / 100 })} w={80} suffix="%" />
            </Assume>
            <Assume label="Venue capacity (people on site)" help="Safe concurrent capacity of the venue.">
              <NumInput value={custom.venueConcurrentCapacity} onChange={(v) => setCustom({ venueConcurrentCapacity: v ?? 0 })} w={120} />
            </Assume>
            <Assume label="Scans per lane per hour" help="Gate throughput assumption: 600 = one verified scan every six seconds.">
              <NumInput value={custom.scansPerLanePerHour} onChange={(v) => setCustom({ scansPerLanePerHour: Math.max(1, v ?? 1) })} w={80} />
            </Assume>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Capacity check" subtitle="Scaled from the 2025 gate records: day-1 share of visitors, both-day visitors and the busiest hour.">
          <dl className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[12.5px]">
            <Cap k="Visitors on day 1" v={fmtInt(res.capacity.day1_visitors)} n={`${fmtPct(m.day1_share_of_visitors, 0)} of unique visitors came on day 1 in 2025`} />
            <Cap k="Footfall (day-visits)" v={fmtInt(res.capacity.footfall_day_visits)} n={`${fmtPct(m.both_days_share, 0)} came both days; this is the figure other festivals quote`} />
            <Cap k="Peak-hour gate admissions" v={fmtInt(res.capacity.peak_hour_admissions)} n={`busiest hour took ${fmtPct(m.peak_hour_share, 0)} of the day in 2025`} />
            <Cap k="Scan lanes needed" v={`${res.capacity.lanes_needed} (plan ${res.capacity.lanes_needed + 3})`} n={`at ${fmtInt(res.scenario.scansPerLanePerHour)} scans per lane per hour, plus a resolution desk`} />
            <Cap k="Peak people on site" v={fmtInt(res.capacity.peak_concurrent)} n={`assumes ${fmtPct(res.scenario.peakConcurrencyShare, 0)} of day-1 visitors on site at the evening peak`} warn={!res.capacity.venue_ok} />
            <Cap k="Venue capacity" v={fmtInt(res.capacity.venue_capacity)} n={res.capacity.venue_ok ? 'fits, with headroom' : 'EXCEEDED: cap registrations or add a day-pass system'} warn={!res.capacity.venue_ok} />
          </dl>
          <p className="mt-3 text-[11px] leading-snug text-ink-3">The real binding constraints are the evening peak and the 10 pm outdoor sound cut-off, not the two-day total. Venue capacity and scan speed are assumptions until the venue is contracted.</p>
        </Card>
        <Card title="14 weeks, built around the exam calendar" subtitle="VTU odd-semester theory and practical exams run 4 Jan – 20 Feb 2027, so on-campus work is front- and back-loaded.">
          <ol className="space-y-2 text-[12.5px]">
            {[
              ['30 Nov – 13 Dec', 'Build and pilot', 'Show-Up Engine MVP, Squad Pass A/B, 10 pilot colleges, ambassador cohort 1 (30).'],
              ['14 Dec – 3 Jan', 'Land-grab before exams', 'Sign 40 colleges and reach 100 ambassadors while campuses are open. Week-6 budget gate.'],
              ['4 Jan – 20 Feb', 'Exam window: digital only', 'Referral loop, community groups, line-up drops. Non-VTU campuses continue.'],
              ['22 Feb – 5 Mar', 'Post-exam surge', 'Campus blitz, cohort 3, RSVP wave from T-7, daily waitlist clearing, gate rehearsal.'],
              ['6 – 7 Mar', 'Festival', 'Gate desk, hourly pending-scan sweep, Day-2 +1 unlock.'],
            ].map(([when, what, detail]) => (
              <li key={when} className="flex gap-3">
                <span className="w-[112px] shrink-0 font-semibold tabular-nums text-ink">{when}</span>
                <span>
                  <span className="font-medium">{what}.</span> <span className="text-ink-2">{detail}</span>
                </span>
              </li>
            ))}
          </ol>
        </Card>
      </div>

      <BetsSection base={base} stretch={stretch} />

      <Card title="What we will not do" subtitle="Ideas considered and rejected, with the evidence.">
        <ul className="grid grid-cols-1 gap-x-6 gap-y-2.5 md:grid-cols-2">
          {REJECTED_IDEAS.map((r) => (
            <li key={r.name} className="text-[12.5px] leading-snug">
              <span className="font-semibold">{r.name}.</span> <span className="text-ink-2">{r.why}</span>
            </li>
          ))}
        </ul>
      </Card>
      <span className="hidden">{nowIst().slice(0, 0)}</span>
    </div>
  );
}

function BetsSection({ base, stretch }: { base: PlanResult; stretch: PlanResult }) {
  const { db, version, askCopilot } = useWorkspace();
  const { openTask } = useTaskEditor();
  const [open, setOpen] = useState<string | null>('B1');
  const [editing, setEditing] = useState<any | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const m = useMemo(() => measure(db), [db, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bets = useMemo(() => db.all('SELECT b.*, t.owner_name FROM bets b LEFT JOIN team t ON t.owner_id = b.owner_id ORDER BY b.sort_order'), [db, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tasks = useMemo(() => listTasks(db), [db, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const recs = useMemo(() => getRecommendations(db, m.as_of_date), [db, version, m.as_of_date]);
  const contrib = useMemo(() => betContributions(base, stretch, m), [base, stretch, m]);
  const totalBase = contrib.reduce((s, c) => s + c.base, 0);

  return (
    <div>
      <SectionTitle hint={`Ranked by priority. Score = incremental verified attendees × confidence ÷ cost-equivalent in ₹ lakh (cash + team time at ${fmtInr(PERSON_WEEK_COST_INR)} per person-week).`}>The five bets</SectionTitle>
      <div className="space-y-2.5">
        {bets.map((b: any, idx: number) => {
          const c = contrib.find((x) => x.bet_id === b.bet_id);
          const score = betScore(c?.base ?? b.incremental_attendees ?? 0, b.confidence, b.budget_inr, b.person_weeks);
          const stretchScore = betScore(c?.stretch ?? b.incremental_attendees ?? 0, b.confidence, b.budget_inr, b.person_weeks);
          const isOpen = open === b.bet_id;
          const st = STANCE[b.stance] ?? STANCE.test;
          const linked = String(b.linked_campaign_ids ?? '').split(',').filter(Boolean);
          const betTasks = tasks.filter((t) => t.bet_id === b.bet_id);
          return (
            <article key={b.bet_id} className="card">
              <button className="flex w-full items-start gap-3 p-4 text-left" onClick={() => setOpen(isOpen ? null : b.bet_id)} aria-expanded={isOpen}>
                <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-ink text-[13px] font-semibold text-white">{idx + 1}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-[14.5px] font-semibold">{b.name}</h3>
                    <Badge tone={st.tone}>{st.label}</Badge>
                    <StatusBadge status={b.status} />
                  </div>
                  <p className="mt-1 text-[12.5px] leading-snug text-ink-2">{b.thesis}</p>
                </div>
                <dl className="hidden shrink-0 grid-cols-4 gap-x-5 text-right md:grid">
                  <Num k="Attendees (base)" v={`+${fmtInt(c?.base ?? b.incremental_attendees)}`} />
                  <Num k="Stretch" v={`+${fmtInt(c?.stretch ?? b.incremental_attendees)}`} />
                  <Num k="Cash + time" v={`${fmtInrCompact(b.budget_inr)} · ${fmtNum(b.person_weeks, 0)} pw`} />
                  <Num k="Score" v={`${fmtInt(score)}`} sub={`stretch ${fmtInt(stretchScore)}`} />
                </dl>
                {isOpen ? <ChevronDown size={16} className="mt-1 shrink-0 text-ink-2" /> : <ChevronRight size={16} className="mt-1 shrink-0 text-ink-2" />}
              </button>
              {isOpen && (
                <div className="border-t border-hair px-4 pb-4 pt-3">
                  <div className="grid grid-cols-1 gap-x-6 gap-y-3 lg:grid-cols-3">
                    <Block title="Why it could work, and how we test it">
                      <KV k="Timeline" v={b.timeline} />
                      <KV k="Test" v={b.test_design} />
                      <KV k="KPIs" v={b.kpis} />
                      <KV k="Confidence" v={`${fmtPct(b.confidence, 0)} · owner ${b.owner_name ?? 'unassigned'}`} />
                    </Block>
                    <Block title="What decides success or failure">
                      <KV k="Critical variable" v={b.critical_variable} />
                      <KV k="Biggest risk" v={b.biggest_risk} />
                      <KV k="Early signal" v={b.early_signal} />
                    </Block>
                    <Block title="Thresholds">
                      <Rule tone="good" k="Scale" v={b.scale_rule} />
                      <Rule tone="warn" k="Change" v={b.change_rule} />
                      <Rule tone="critical" k="Stop" v={b.stop_rule} />
                      <KV k="Then" v={b.action_if_changes} />
                    </Block>
                  </div>
                  {linked.length > 0 && (
                    <div className="mt-3 rounded-lg bg-[#f7f8f9] p-2.5">
                      <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-2">
                        Live evidence from the 2025 analogue <BasisTag basis="measured" />
                      </div>
                      <div className="flex flex-wrap gap-x-6 gap-y-1.5 text-[12.5px]">
                        {linked.map((id) => {
                          const r = recs.items.find((x) => x.campaign_id === id);
                          if (!r) return null;
                          return (
                            <span key={id} className="inline-flex flex-wrap items-center gap-1.5">
                              <b>{r.campaign_name}</b> <VerdictBadge verdict={r.verdict} />
                              <span className="text-ink-2">{r.evidence.filter((e) => ['Verified attendees', 'Show rate', 'Cost per attendee', 'Efficiency index'].includes(e.label)).map((e) => `${e.label.toLowerCase()} ${e.value}`).join(' · ')}</span>
                            </span>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <Button size="sm" icon={<ListPlus size={13} />} onClick={() => openTask({ bet_id: b.bet_id, owner_id: b.owner_id, campaign_id: linked[0] ?? null })}>
                      Add task
                    </Button>
                    <Button size="sm" icon={<Pencil size={13} />} onClick={() => setEditing(b)}>
                      Edit bet
                    </Button>
                    <Button size="sm" variant="ghost" icon={<Sparkles size={13} />} onClick={() => askCopilot(`Review bet ${b.bet_id} "${b.name}". What does our 2025 data say for and against it, and are its scale / change / stop thresholds sensible?`)}>
                      Review with copilot
                    </Button>
                    <span className="ml-1 text-[11.5px] text-ink-2">
                      {betTasks.length} task{betTasks.length === 1 ? '' : 's'} · {betTasks.filter((t) => t.status === 'done').length} done
                    </span>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </div>
      <p className="mt-2 text-[11.5px] leading-snug text-ink-3">
        The five bets add {fmtInt(totalBase)} verified attendees over the {fmtInt(m.total_visitors)} of 2025 in the base case; always-on channels and walk-ins add the rest. Show-Up Engine ranks third despite a lower base score because bets 1, 2 and 4 pay
        rewards on verified check-ins and need its QR and RSVP rails first.
      </p>
      {editing && <BetModal bet={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function BetModal({ bet, onClose }: { bet: any; onClose: () => void }) {
  const { db, mutate, toast } = useWorkspace();
  const team = useMemo(() => listTeam(db), [db]);
  const [f, setF] = useState({ ...bet });
  const set = (p: Record<string, unknown>) => setF((x: any) => ({ ...x, ...p }));
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`Edit bet ${bet.bet_id} · ${bet.name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              mutate((d) => {
                d.run('UPDATE bets SET stance = ?, status = ?, owner_id = ?, budget_inr = ?, person_weeks = ?, confidence = ?, scale_rule = ?, change_rule = ?, stop_rule = ?, updated_at = ? WHERE bet_id = ?', [
                  f.stance,
                  f.status,
                  f.owner_id || null,
                  Math.round(Number(f.budget_inr) || 0),
                  Number(f.person_weeks) || 0,
                  Math.max(0, Math.min(1, Number(f.confidence) || 0)),
                  f.scale_rule,
                  f.change_rule,
                  f.stop_rule,
                  nowIst(),
                  bet.bet_id,
                ]);
                d.run("INSERT INTO change_log (at, actor, entity, entity_id, action, detail) VALUES (?, 'user', 'bet', ?, 'update', ?)", [nowIst(), bet.bet_id, JSON.stringify({ stance: f.stance, status: f.status, budget_inr: f.budget_inr, confidence: f.confidence })]);
              });
              toast('Bet updated. Scores recalculated.');
              onClose();
            }}
          >
            Save bet
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-3 gap-3">
        <Field label="Stance">
          <select className="input" value={f.stance} onChange={(e) => set({ stance: e.target.value })}>
            {Object.entries(STANCE).map(([k, v]) => (
              <option key={k} value={k}>
                {v.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select className="input" value={f.status} onChange={(e) => set({ status: e.target.value })}>
            {['planned', 'in_progress', 'paused', 'stopped', 'done'].map((s) => (
              <option key={s} value={s}>
                {s.replace('_', ' ')}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Owner">
          <select className="input" value={f.owner_id ?? ''} onChange={(e) => set({ owner_id: e.target.value })}>
            <option value="">Unassigned</option>
            {team.map((t) => (
              <option key={t.owner_id} value={t.owner_id}>
                {t.owner_name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Cash budget (₹)">
          <input className="input" inputMode="numeric" value={f.budget_inr} onChange={(e) => set({ budget_inr: e.target.value.replace(/[^\d]/g, '') })} />
        </Field>
        <Field label="Team time (person-weeks)">
          <input className="input" type="number" step="1" value={f.person_weeks} onChange={(e) => set({ person_weeks: e.target.value })} />
        </Field>
        <Field label="Confidence (0-1)">
          <input className="input" type="number" step="0.05" min="0" max="1" value={f.confidence} onChange={(e) => set({ confidence: e.target.value })} />
        </Field>
        <Field label="Scale when" className="col-span-3">
          <textarea className="input min-h-[44px]" value={f.scale_rule ?? ''} onChange={(e) => set({ scale_rule: e.target.value })} />
        </Field>
        <Field label="Change when" className="col-span-3">
          <textarea className="input min-h-[44px]" value={f.change_rule ?? ''} onChange={(e) => set({ change_rule: e.target.value })} />
        </Field>
        <Field label="Stop when" className="col-span-3">
          <textarea className="input min-h-[44px]" value={f.stop_rule ?? ''} onChange={(e) => set({ stop_rule: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

// --- small presentational helpers -------------------------------------------------------------
function Fact({ big, label, note, basis }: { big: string; label: string; note: string; basis: 'sourced' | 'estimate' }) {
  return (
    <div className="rounded-lg bg-[#f7f8f9] p-3">
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-[20px] font-semibold tracking-tight">{big}</div>
        <BasisTag basis={basis} />
      </div>
      <div className="text-[12.5px] font-medium">{label}</div>
      <p className="mt-1 text-[11.5px] leading-snug text-ink-2">{note}</p>
    </div>
  );
}
function Head({ label, value, sub, hero }: { label: string; value: string; sub: string; hero?: boolean }) {
  return (
    <div className={cx('card p-3.5', hero && 'bg-brand-50/50')}>
      <div className="text-[11.5px] font-medium text-ink-2">{label}</div>
      <div className={cx('mt-0.5 font-semibold leading-tight tracking-tight', hero ? 'text-[28px]' : 'text-[22px]')}>{value}</div>
      <div className="mt-1 text-[11px] leading-snug text-ink-3">{sub}</div>
    </div>
  );
}
function Cap({ k, v, n, warn }: { k: string; v: string; n: string; warn?: boolean }) {
  return (
    <div>
      <dt className="text-[11px] uppercase tracking-wide text-ink-3">{k}</dt>
      <dd className={cx('text-[17px] font-semibold tabular-nums', warn && 'text-critical-text')}>{v}</dd>
      <dd className="text-[11px] leading-snug text-ink-2">{n}</dd>
    </div>
  );
}
function Num({ k, v, sub }: { k: string; v: string; sub?: string }) {
  return (
    <div>
      <dt className="whitespace-nowrap text-[10.5px] uppercase tracking-wide text-ink-3">{k}</dt>
      <dd className="whitespace-nowrap text-[13.5px] font-semibold tabular-nums">{v}</dd>
      {sub && <dd className="whitespace-nowrap text-[10.5px] text-ink-3">{sub}</dd>}
    </div>
  );
}
function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-2">{title}</div>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}
function KV({ k, v }: { k: string; v: string }) {
  return (
    <p className="text-[12.5px] leading-snug">
      <span className="font-medium text-ink">{k}: </span>
      <span className="text-ink-2">{v}</span>
    </p>
  );
}
function Rule({ tone, k, v }: { tone: 'good' | 'warn' | 'critical'; k: string; v: string }) {
  return (
    <p className="flex gap-1.5 text-[12.5px] leading-snug">
      <Badge tone={tone} className="mt-px h-fit shrink-0">
        {k}
      </Badge>
      <span className="text-ink-2">{v}</span>
    </p>
  );
}
function Assume({ label, help, children }: { label: string; help: string; children: React.ReactNode }) {
  return (
    <div>
      <span className="label inline-flex items-center gap-1">
        {label} <InfoTip text={help} />
      </span>
      {children}
    </div>
  );
}
function NumInput({ value, onChange, w = 80, step, placeholder, suffix }: { value: number | null; onChange: (v: number | null) => void; w?: number; step?: number; placeholder?: string; suffix?: string }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value == null ? '' : String(Number(value.toFixed(4))));
  return (
    <span className="inline-flex items-center gap-1">
      <input
        className="input h-7 text-right tabular-nums"
        style={{ width: w }}
        type="number"
        step={step ?? 1}
        value={shown}
        placeholder={placeholder}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          if (text == null) return;
          const n = text.trim() === '' ? null : Number(text);
          setText(null);
          if (n == null || Number.isFinite(n)) onChange(n);
        }}
        onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
      />
      {suffix && <span className="text-[11.5px] text-ink-2">{suffix}</span>}
    </span>
  );
}
