import { useMemo, useState } from 'react';
import { ArrowRight, ListPlus, RotateCcw, Scale, SlidersHorizontal, Sparkles } from 'lucide-react';
import { useData, useWorkspace } from '../state';
import { DEFAULT_THRESHOLDS, THRESHOLD_HELP, getInsights, getRecommendations, getThresholds, saveThresholds, simulateReallocation, type Recommendation, type Thresholds } from '../data/insights';
import { listDecisions, logDecision } from '../data/mutations';
import { fmtDate, fmtDateTime, fmtInr, fmtInt, fmtPct } from '../data/format';
import { BasisTag, Button, Card, InfoTip, SectionTitle, VerdictBadge, cx } from '../ui/kit';
import { InsightCard } from '../ui/InsightCard';
import { useTaskEditor } from '../ui/TaskModal';

export function Decisions() {
  const { asOf, db, version, mutate, toast, askCopilot } = useWorkspace();
  const { openTask } = useTaskEditor();
  const recs = useData((d) => getRecommendations(d));
  const insights = useData((d) => getInsights(d));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const decisions = useMemo(() => listDecisions(db), [db, version]);
  const [showThresholds, setShowThresholds] = useState(false);
  const pre = recs.phase === 'pre_event';
  const counts = recs.items.reduce<Record<string, number>>((m, r) => ({ ...m, [r.verdict]: (m[r.verdict] ?? 0) + 1 }), {});

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[19px] font-semibold tracking-tight">Decisions</h1>
          <p className="max-w-3xl text-[12.5px] text-ink-2">
            Scale, change, hold or stop each campaign, from rules you can read and edit. As of {fmtDate(asOf)} the outcome is <b>{recs.outcome_unit}</b>
            {pre ? ' because attendance cannot be observed before gates open; quality is read from intent proxies instead.' : '.'}
          </p>
        </div>
        <div className="flex gap-2">
          <Button icon={<SlidersHorizontal size={14} />} onClick={() => setShowThresholds((s) => !s)}>
            {showThresholds ? 'Hide thresholds' : 'Edit thresholds'}
          </Button>
          <Button icon={<Sparkles size={14} />} onClick={() => askCopilot('Given the current scale / change / stop verdicts, where should the next ₹50,000 go and what should we stop? Show the numbers and then propose the tasks.')}>
            Ask copilot for a plan
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
        {(['stop', 'change', 'scale', 'hold'] as const).map((v) => (
          <span key={v} className="inline-flex items-center gap-1.5 rounded-lg border border-hair bg-white px-2.5 py-1.5">
            <VerdictBadge verdict={v} /> <b className="tabular-nums">{counts[v] ?? 0}</b> campaign{(counts[v] ?? 0) === 1 ? '' : 's'}
          </span>
        ))}
        <span className="text-ink-2">
          Blended cost: <b className="text-ink">{fmtInr(pre ? recs.portfolio.cost_per_confirmed : recs.portfolio.cost_per_attendee)}</b> per {pre ? 'confirmed registration' : 'verified attendee'}
          {!pre && (
            <>
              {' '}
              · portfolio show rate <b className="text-ink">{fmtPct(recs.portfolio.show_rate)}</b>
            </>
          )}
        </span>
      </div>

      {showThresholds && <ThresholdEditor />}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {recs.items.map((r) => (
          <RecCard
            key={r.campaign_id}
            rec={r}
            onTask={() =>
              openTask({
                title: `${r.verdict[0].toUpperCase() + r.verdict.slice(1)} ${r.campaign_name}: ${r.actions[0].replace(/\.$/, '').slice(0, 90)}`,
                description: r.actions.join(' '),
                campaign_id: r.campaign_id,
                owner_id: r.owner_id,
                priority: r.verdict === 'stop' || r.verdict === 'change' ? 'high' : 'medium',
                evidence: `As of ${asOf}: ${r.reasons.join(' ')}`,
                source: 'recommendation',
                due_in_days: 5,
              })
            }
            onDecide={() => {
              mutate((d) => logDecision(d, { campaign_id: r.campaign_id, action: r.verdict, rationale: r.headline, evidence: r.reasons.join(' '), source: 'recommendation' }));
              toast(`Decision logged: ${r.verdict} ${r.campaign_name}`);
            }}
            onAsk={() => askCopilot(`The decision engine says "${r.verdict}" for ${r.campaign_name} (${r.campaign_id}). Do you agree? Verify the numbers, give the strongest counter-argument, then recommend.`)}
          />
        ))}
      </div>

      <Reallocation />

      <div>
        <SectionTitle hint="Everything the diagnostic engine flagged on this date, most severe first.">All findings ({insights.length})</SectionTitle>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {insights.map((i) => (
            <InsightCard key={i.id} insight={i} />
          ))}
        </div>
      </div>

      <Card pad={false} title="Decision log" subtitle="Every decision recorded from this page or confirmed in the copilot, with the evidence at the time.">
        {decisions.length === 0 ? (
          <p className="px-4 pb-4 pt-3 text-[12.5px] text-ink-2">No decisions logged yet. Use “Log this decision” on a card above.</p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Logged</th>
                  <th className="th">Snapshot</th>
                  <th className="th">Campaign</th>
                  <th className="th">Decision</th>
                  <th className="th">Rationale and evidence</th>
                  <th className="th">By</th>
                </tr>
              </thead>
              <tbody>
                {decisions.map((d) => (
                  <tr key={d.decision_id}>
                    <td className="td whitespace-nowrap text-ink-2">{fmtDateTime(d.decided_at)}</td>
                    <td className="td whitespace-nowrap text-ink-2">{fmtDate(d.as_of_date)}</td>
                    <td className="td whitespace-nowrap font-medium">{d.campaign_name ?? d.bet_id ?? '—'}</td>
                    <td className="td">
                      <VerdictBadge verdict={d.action} />
                    </td>
                    <td className="td min-w-[280px] text-[12px] leading-snug">
                      <div className="font-medium text-ink">{d.rationale}</div>
                      <div className="text-ink-2">{d.evidence}</div>
                    </td>
                    <td className="td whitespace-nowrap text-ink-2">{d.decided_by}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function RecCard({ rec, onTask, onDecide, onAsk }: { rec: Recommendation; onTask: () => void; onDecide: () => void; onAsk: () => void }) {
  const { navigate } = useWorkspace();
  return (
    <article className="card p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <button className="text-left text-[14px] font-semibold hover:underline" onClick={() => navigate(`/campaigns/${rec.campaign_id}`)}>
            {rec.campaign_name}
          </button>
          <div className="text-[11.5px] text-ink-3">
            {rec.campaign_id} · owner {rec.owner_name ?? 'unassigned'} · confidence {rec.confidence}
          </div>
        </div>
        <VerdictBadge verdict={rec.verdict} />
      </div>
      <p className="mt-2 text-[13px] font-medium text-ink">{rec.headline}</p>
      <p className="mt-0.5 text-[11.5px] text-ink-3">Rule: {rec.rule}</p>
      <dl className="mt-2.5 grid grid-cols-4 gap-x-3 gap-y-1.5 rounded-lg bg-[#f7f8f9] p-2.5">
        {rec.evidence.map((e) => (
          <div key={e.label}>
            <dt className="truncate text-[10.5px] uppercase tracking-wide text-ink-3">{e.label}</dt>
            <dd className="text-[12.5px] font-semibold tabular-nums">{e.value}</dd>
          </div>
        ))}
      </dl>
      <ul className="mt-2.5 space-y-1 text-[12.5px] leading-snug text-ink-2">
        {rec.reasons.map((r, i) => (
          <li key={i}>• {r}</li>
        ))}
      </ul>
      <ul className="mt-2 space-y-1 text-[12.5px] leading-snug text-ink">
        {rec.actions.map((a, i) => (
          <li key={i} className="flex gap-1.5">
            <ArrowRight size={13} className="mt-0.5 shrink-0 text-brand-500" /> {a}
          </li>
        ))}
      </ul>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <Button size="sm" icon={<ListPlus size={13} />} onClick={onTask}>
          Create task
        </Button>
        <Button size="sm" icon={<Scale size={13} />} onClick={onDecide}>
          Log this decision
        </Button>
        <Button size="sm" variant="ghost" icon={<Sparkles size={13} />} onClick={onAsk}>
          Challenge with copilot
        </Button>
      </div>
    </article>
  );
}

function Reallocation() {
  const { asOf } = useWorkspace();
  const { openTask } = useTaskEditor();
  const recs = useData((d) => getRecommendations(d));
  const worst = recs.items.find((r) => r.verdict === 'stop') ?? recs.items.find((r) => r.verdict === 'change') ?? recs.items[0];
  const best = [...recs.items].filter((r) => r.verdict === 'scale' && r.channel !== 'organic').sort((a, b) => (b.efficiency_index ?? 0) - (a.efficiency_index ?? 0))[0] ?? recs.items[recs.items.length - 1];
  const [from, setFrom] = useState(worst?.campaign_id ?? '');
  const [to, setTo] = useState(best?.campaign_id ?? '');
  const [amount, setAmount] = useState(30000);
  const [factor, setFactor] = useState(0.7);
  const sim = useData(
    (d) => {
      try {
        return from && to && from !== to ? simulateReallocation(d, { from, to, amount, diminishingFactor: factor }) : null;
      } catch {
        return null;
      }
    },
    [from, to, amount, factor],
  );
  return (
    <Card title="What if we move budget?" subtitle="A quick what-if using each campaign’s cost per outcome to date. Averages are not marginal costs, so the conservative case discounts the gain." actions={<BasisTag basis="estimate" />}>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_1.2fr]">
        <div className="grid grid-cols-2 gap-3">
          <label className="block">
            <span className="label">Take from</span>
            <select className="input" value={from} onChange={(e) => setFrom(e.target.value)}>
              {recs.items.map((r) => (
                <option key={r.campaign_id} value={r.campaign_id}>
                  {r.campaign_name} ({r.verdict})
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="label">Give to</span>
            <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>
              {recs.items.map((r) => (
                <option key={r.campaign_id} value={r.campaign_id}>
                  {r.campaign_name} ({r.verdict})
                </option>
              ))}
            </select>
          </label>
          <label className="col-span-2 block">
            <span className="label">Amount: {fmtInr(amount)}</span>
            <input type="range" min={5000} max={100000} step={5000} value={amount} onChange={(e) => setAmount(Number(e.target.value))} className="w-full accent-brand-500" />
          </label>
          <label className="col-span-2 block">
            <span className="label inline-flex items-center gap-1">
              Diminishing-returns factor: {factor.toFixed(2)} <InfoTip text="How much of the average-cost gain survives when a channel is pushed harder. 1.0 = no decay (optimistic). There is no experiment in the data to measure this, so it is your assumption." />
            </span>
            <input type="range" min={0.3} max={1} step={0.05} value={factor} onChange={(e) => setFactor(Number(e.target.value))} className="w-full accent-brand-500" />
          </label>
        </div>
        <div className="rounded-xl bg-[#f7f8f9] p-3.5 text-[12.5px]">
          {!sim ? (
            <p className="text-ink-2">Pick two different campaigns.</p>
          ) : sim.net_linear == null ? (
            <p className="text-ink-2">One of these campaigns has no {sim.outcome_unit} yet, so a cost per outcome cannot be computed.</p>
          ) : (
            <>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <div className="text-[10.5px] uppercase tracking-wide text-ink-3">Lost at {sim.from.campaign_name}</div>
                  <div className="text-[18px] font-semibold text-critical-text">−{fmtInt(sim.from.outcome_lost)}</div>
                  <div className="text-[11px] text-ink-2">at {fmtInr(sim.from.cost_per_outcome)} each</div>
                </div>
                <div>
                  <div className="text-[10.5px] uppercase tracking-wide text-ink-3">Gained at {sim.to.campaign_name}</div>
                  <div className="text-[18px] font-semibold text-good-text">+{fmtInt(sim.to.outcome_gained_conservative)}</div>
                  <div className="text-[11px] text-ink-2">
                    +{fmtInt(sim.to.outcome_gained_linear)} if cost holds at {fmtInr(sim.to.cost_per_outcome)}
                  </div>
                </div>
                <div>
                  <div className="text-[10.5px] uppercase tracking-wide text-ink-3">Net {sim.outcome_unit}</div>
                  <div className={cx('text-[18px] font-semibold', (sim.net_conservative ?? 0) >= 0 ? 'text-good-text' : 'text-critical-text')}>
                    {(sim.net_conservative ?? 0) >= 0 ? '+' : '−'}
                    {fmtInt(Math.abs(sim.net_conservative ?? 0))}
                  </div>
                  <div className="text-[11px] text-ink-2">
                    conservative · {sim.net_linear >= 0 ? '+' : '−'}
                    {fmtInt(Math.abs(sim.net_linear))} linear
                  </div>
                </div>
              </div>
              <ul className="mt-3 space-y-1 text-[11.5px] leading-snug text-ink-2">
                {sim.assumptions.map((a, i) => (
                  <li key={i}>• {a}</li>
                ))}
              </ul>
              <Button
                size="sm"
                className="mt-3"
                icon={<ListPlus size={13} />}
                onClick={() =>
                  openTask({
                    title: `Move ${fmtInr(amount)} from ${sim.from.campaign_name} to ${sim.to.campaign_name}`,
                    description: `Reallocate in steps and re-check cost per ${sim.outcome_unit.replace(/s$/, '')} after each step.`,
                    campaign_id: sim.to.campaign_id,
                    priority: 'high',
                    evidence: `As of ${asOf}: ${sim.from.campaign_name} costs ${fmtInr(sim.from.cost_per_outcome)} per ${sim.outcome_unit.replace(/s$/, '')}, ${sim.to.campaign_name} ${fmtInr(sim.to.cost_per_outcome)}.`,
                    expected_impact: `≈ ${(sim.net_conservative ?? 0) >= 0 ? '+' : '−'}${fmtInt(Math.abs(sim.net_conservative ?? 0))} ${sim.outcome_unit} (conservative, factor ${factor.toFixed(2)})`,
                    source: 'recommendation',
                    due_in_days: 3,
                  })
                }
              >
                Turn this into a task
              </Button>
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

function ThresholdEditor() {
  const { db, mutate, toast, version } = useWorkspace();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const current = useMemo(() => getThresholds(db), [db, version]);
  const [t, setT] = useState<Thresholds>(current);
  const dirty = JSON.stringify(t) !== JSON.stringify(current);
  const keys = Object.keys(THRESHOLD_HELP) as Array<keyof Thresholds>;
  return (
    <Card
      title="Scale / change / stop thresholds"
      subtitle="These rules drive every verdict on this page and the copilot’s recommendations. Change one and the verdicts recalculate."
      actions={
        <>
          <Button size="sm" variant="ghost" icon={<RotateCcw size={13} />} onClick={() => setT(DEFAULT_THRESHOLDS)}>
            Defaults
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!dirty}
            onClick={() => {
              mutate((d) => saveThresholds(d, t));
              toast('Thresholds saved. Verdicts recalculated.');
            }}
          >
            Save
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-x-5 gap-y-3 md:grid-cols-2 xl:grid-cols-3">
        {keys.map((k) => {
          const h = THRESHOLD_HELP[k];
          const pct = h.unit === 'pct';
          return (
            <label key={k} className="block">
              <span className="label inline-flex items-center gap-1">
                {h.label} <InfoTip text={h.help} />
              </span>
              <div className="flex items-center gap-1.5">
                <input
                  className="input w-24 text-right tabular-nums"
                  type="number"
                  step={pct ? 1 : h.unit === 'x' ? 0.05 : 1}
                  value={pct ? Math.round(t[k] * 100) : t[k]}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (Number.isFinite(n)) setT({ ...t, [k]: pct ? n / 100 : n });
                  }}
                />
                <span className="text-[12px] text-ink-2">{{ x: '×', pct: '%', count: 'registrations', days: 'days', pp: 'pp' }[h.unit]}</span>
              </div>
            </label>
          );
        })}
      </div>
    </Card>
  );
}
