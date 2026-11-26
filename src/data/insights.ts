/**
 * Decision engine: projections, bottlenecks, scale / change / hold / stop verdicts and diagnostic insights.
 *
 * Everything is deterministic and rule-based on purpose: the thresholds are visible, editable and the
 * same ones described in the strategy slides. The AI copilot calls these functions as tools, so its
 * recommendations rest on the same arithmetic the team sees on the Decisions page.
 */
import type { Db } from './db';
import { getSetting, setSetting } from './schema';
import { fmtInr, fmtInt, fmtPct } from './format';
import {
  addDays,
  diffDays,
  getBacklog,
  getCampaignFunnel,
  getDailySeries,
  getEvent,
  getGateStats,
  getKpis,
  getNurtureStats,
  getPeriodDrivers,
  ratio,
  type CampaignRow,
  type Kpis,
  type Phase,
} from './metrics';

// ---------------------------------------------------------------------------------------------
// Thresholds
// ---------------------------------------------------------------------------------------------
export interface Thresholds {
  /** efficiency index (share of outcome / share of spend) at or above which a campaign earns more budget */
  scaleMinEfficiency: number;
  /** efficiency index at or below which new spend should stop */
  stopMaxEfficiency: number;
  /** registered -> verified attendee rate needed to scale (post-event) */
  scaleMinShowRate: number;
  /** registered -> verified attendee rate below which a campaign is failing on quality (post-event) */
  stopMaxShowRate: number;
  /** pre-event intent proxy: programme-download rate below this fraction of the portfolio rate = low intent */
  lowIntentRatio: number;
  /** cancel rate above this multiple of the portfolio cancel rate = quality warning */
  highCancelMultiple: number;
  /** minimum registrations before a verdict other than HOLD is issued */
  minRegistrations: number;
  /** waitlist SLA in days */
  waitlistMaxDays: number;
  /** an 'interested' registration older than this without confirmation is stale */
  staleInterestedDays: number;
  /** budget pacing tolerance: utilisation minus time elapsed, in percentage points */
  budgetPaceTolerancePp: number;
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  scaleMinEfficiency: 1.2,
  stopMaxEfficiency: 0.6,
  scaleMinShowRate: 0.7,
  stopMaxShowRate: 0.6,
  lowIntentRatio: 0.7,
  highCancelMultiple: 1.5,
  minRegistrations: 30,
  waitlistMaxDays: 3,
  staleInterestedDays: 5,
  budgetPaceTolerancePp: 10,
};

export const THRESHOLD_HELP: Record<keyof Thresholds, { label: string; help: string; unit: 'x' | 'pct' | 'count' | 'days' | 'pp' }> = {
  scaleMinEfficiency: { label: 'Scale: efficiency index at least', help: 'Share of outcome divided by share of spend. 1.0 = pulling its weight.', unit: 'x' },
  stopMaxEfficiency: { label: 'Stop: efficiency index at most', help: 'At or below this (together with a quality failure) new spend stops.', unit: 'x' },
  scaleMinShowRate: { label: 'Scale: show rate at least', help: 'Verified attendees / registrations. Only observable once gates open.', unit: 'pct' },
  stopMaxShowRate: { label: 'Stop: show rate below', help: 'Below this the campaign is buying registrations that do not attend.', unit: 'pct' },
  lowIntentRatio: { label: 'Low intent: programme-download rate below × portfolio', help: 'Pre-event proxy for show rate. Share of registrants who downloaded the programme vs the portfolio average.', unit: 'x' },
  highCancelMultiple: { label: 'Quality warning: cancel rate above × portfolio', help: 'Cancellations as a multiple of the portfolio cancel rate.', unit: 'x' },
  minRegistrations: { label: 'Minimum registrations for a verdict', help: 'Below this sample size the engine says HOLD rather than guess.', unit: 'count' },
  waitlistMaxDays: { label: 'Waitlist SLA', help: 'A waitlisted registration older than this is a leak.', unit: 'days' },
  staleInterestedDays: { label: 'Unconfirmed after', help: 'An interested registration with no confirmation after this many days is stale.', unit: 'days' },
  budgetPaceTolerancePp: { label: 'Budget pacing tolerance', help: 'Allowed gap between budget utilisation and campaign time elapsed.', unit: 'pp' },
};

export function getThresholds(db: Db): Thresholds {
  return { ...DEFAULT_THRESHOLDS, ...getSetting<Partial<Thresholds>>(db, 'thresholds', {}) };
}
export function saveThresholds(db: Db, t: Thresholds): void {
  setSetting(db, 'thresholds', t);
}

// ---------------------------------------------------------------------------------------------
// Projection
// ---------------------------------------------------------------------------------------------
export interface Projection {
  as_of_date: string;
  phase: Phase;
  days_left_to_register: number;
  registrations_now: number;
  reg_rate_7d: number;
  reg_rate_14d: number;
  reg_rate_28d: number;
  projected_registrations: { low: number; mid: number; high: number };
  registration_goal: number | null;
  required_daily_registrations: number | null;
  /** show-rate used for the visitor projection */
  show_rate_used: number | null;
  show_rate_basis: 'plan_implied' | 'observed' | 'none';
  projected_visitors: { low: number; mid: number; high: number } | null;
  visitor_goal: number | null;
  visitors_now: number;
  projected_spend_inr: number;
  budget_inr: number | null;
  spend_rate_14d: number;
  method: string[];
}

const trailing = (values: number[], endIdx: number, window: number): number => {
  const start = Math.max(0, endIdx - window + 1);
  const n = endIdx - start + 1;
  if (n <= 0) return 0;
  let s = 0;
  for (let i = start; i <= endIdx; i++) s += values[i];
  return s / n;
};

/**
 * Run-rate projection using only information available on the as-of date.
 * Before gates open the show rate is NOT observable, so the plan's own implied show rate
 * (visitor goal / registration goal of the target version in force) is used and labelled as an assumption.
 */
export function getProjection(db: Db, asOf?: string | null): Projection {
  return db.withAsOf(asOf, () => {
    const date = db.getAsOf();
    const k = getKpis(db);
    const ev = getEvent(db);
    const series = getDailySeries(db);
    const idx = Math.max(0, Math.min(series.length - 1, diffDays(date, ev.history_start)));
    const regs = series.map((p) => p.registrations);
    const spend = series.map((p) => p.spend);
    const r7 = trailing(regs, idx, 7);
    const r14 = trailing(regs, idx, 14);
    const r28 = trailing(regs, idx, 28);
    const s14 = trailing(spend, idx, 14);
    // Registration closes the day before gates open.
    const daysLeft = Math.max(0, diffDays(ev.event_start_date, date) - 1);
    const spendDaysLeft = Math.max(0, diffDays(ev.event_end_date, date));
    const rates = [r7, r14, r28];
    const proj = (rate: number) => Math.round(k.external_registrations + rate * daysLeft);
    const projected_registrations = { low: proj(Math.min(...rates)), mid: proj(r14), high: proj(Math.max(...rates)) };
    const method: string[] = [];
    let projected_visitors: Projection['projected_visitors'] = null;
    let show: number | null = null;
    let basis: Projection['show_rate_basis'] = 'none';
    if (k.phase === 'pre_event') {
      show = k.plan_implied_show_rate;
      basis = show == null ? 'none' : 'plan_implied';
      method.push(`Registrations: current ${fmtInt(k.external_registrations)} + trailing 14-day rate (${r14.toFixed(1)}/day) × ${daysLeft} registration day(s) left. Range uses the slowest and fastest of the 7/14/28-day rates.`);
      if (show != null) {
        projected_visitors = {
          low: Math.round(projected_registrations.low * show),
          mid: Math.round(projected_registrations.mid * show),
          high: Math.round(projected_registrations.high * show),
        };
        method.push(
          `Visitors: projected registrations × ${fmtPct(show)} plan-implied show rate (visitor goal ÷ registration goal of "${k.target_version}"). This is an ASSUMPTION: attendance is not observable until gates open, and walk-ins are not forecast.`,
        );
      } else method.push('Visitors: not projected because no target version provides an implied show rate.');
    } else {
      show = k.show_rate;
      basis = 'observed';
      projected_visitors = { low: k.verified_external_visitors, mid: k.verified_external_visitors, high: k.verified_external_visitors };
      method.push(
        k.phase === 'event_live'
          ? 'Event in progress: visitor figure is the verified count so far (not a forecast of the remaining day).'
          : 'Event finished: visitor figure is the final verified count, not a projection.',
      );
    }
    method.push(`Spend: current ${fmtInr(k.marketing_spend_inr)} + trailing 14-day spend rate (${fmtInr(s14)}/day) × ${spendDaysLeft} day(s) to event end.`);
    return {
      as_of_date: date,
      phase: k.phase,
      days_left_to_register: daysLeft,
      registrations_now: k.external_registrations,
      reg_rate_7d: r7,
      reg_rate_14d: r14,
      reg_rate_28d: r28,
      projected_registrations,
      registration_goal: k.registration_goal,
      required_daily_registrations: k.registration_goal != null && daysLeft > 0 ? Math.max(0, (k.registration_goal - k.external_registrations) / daysLeft) : null,
      show_rate_used: show,
      show_rate_basis: basis,
      projected_visitors,
      visitor_goal: k.unique_external_visitors_goal,
      visitors_now: k.verified_external_visitors,
      projected_spend_inr: Math.round(k.marketing_spend_inr + s14 * spendDaysLeft),
      budget_inr: k.marketing_budget_inr,
      spend_rate_14d: s14,
      method,
    };
  });
}

/** Backtest: what the run-rate method projected on each past date versus what finally happened. */
export function getProjectionBacktest(db: Db, stepDays = 7): Array<{ date: string; projected_registrations: number; projected_visitors: number | null; actual_registrations: number; actual_visitors: number }> {
  const ev = getEvent(db);
  const final = getKpis(db, ev.history_end);
  const out: Array<{ date: string; projected_registrations: number; projected_visitors: number | null; actual_registrations: number; actual_visitors: number }> = [];
  for (let d = addDays(ev.history_start, 13); d < ev.event_start_date; d = addDays(d, stepDays)) {
    const p = getProjection(db, d);
    out.push({
      date: d,
      projected_registrations: p.projected_registrations.mid,
      projected_visitors: p.projected_visitors?.mid ?? null,
      actual_registrations: final.external_registrations,
      actual_visitors: final.verified_external_visitors,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Portfolio benchmarks + bottlenecks
// ---------------------------------------------------------------------------------------------
export interface Portfolio {
  spend: number;
  sessions: number;
  identified: number;
  registrations: number;
  confirmed: number;
  cancelled: number;
  attendees: number;
  programme_downloads: number;
  session_to_identified: number | null;
  identified_to_registered: number | null;
  registered_to_confirmed: number | null;
  confirmed_to_attended: number | null;
  show_rate: number | null;
  cancel_rate: number | null;
  programme_download_rate: number | null;
  cost_per_registration: number | null;
  cost_per_confirmed: number | null;
  cost_per_attendee: number | null;
}

export function getPortfolio(rows: CampaignRow[], attendedKnown: boolean): Portfolio {
  const s = (k: keyof CampaignRow) => rows.reduce((t, r) => t + ((r[k] as number) ?? 0), 0);
  const spend = rows.reduce((t, r) => t + Math.max(0, r.spend_inr), 0);
  const sessions = s('landing_sessions');
  const identified = s('identified_people');
  const registrations = s('registrations');
  const confirmed = s('confirmed');
  const cancelled = s('cancelled');
  const attendees = s('verified_attendees');
  const downloads = s('registrants_with_programme_download');
  return {
    spend,
    sessions,
    identified,
    registrations,
    confirmed,
    cancelled,
    attendees,
    programme_downloads: downloads,
    session_to_identified: ratio(identified, sessions),
    identified_to_registered: ratio(registrations, identified),
    registered_to_confirmed: ratio(confirmed, registrations),
    confirmed_to_attended: attendedKnown ? ratio(attendees, confirmed) : null,
    show_rate: attendedKnown ? ratio(attendees, registrations) : null,
    cancel_rate: ratio(cancelled, registrations),
    programme_download_rate: ratio(downloads, registrations),
    cost_per_registration: ratio(spend, registrations),
    cost_per_confirmed: ratio(spend, confirmed),
    cost_per_attendee: attendedKnown ? ratio(spend, attendees) : null,
  };
}

export interface Bottleneck {
  stage: 'session_to_identified' | 'identified_to_registered' | 'registered_to_confirmed' | 'confirmed_to_attended';
  label: string;
  own: number;
  benchmark: number;
  /** extra outcome units (verified attendees post-event, confirmed registrations pre-event) if this stage matched the portfolio rate */
  upside: number;
  upside_unit: 'verified attendees' | 'confirmed registrations';
}

const STAGE_LABEL: Record<Bottleneck['stage'], string> = {
  session_to_identified: 'Landing session → identified person',
  identified_to_registered: 'Identified → registered',
  registered_to_confirmed: 'Registered → confirmed',
  confirmed_to_attended: 'Confirmed → attended',
};

/**
 * The bottleneck of a campaign = the controllable stage (from the landing page onwards) where lifting
 * the campaign to the portfolio rate would add the most outcome, holding its other stages fixed.
 */
export function findBottleneck(row: CampaignRow, pf: Portfolio, attendedKnown: boolean): Bottleneck | null {
  const stages: Array<[Bottleneck['stage'], number | null, number | null]> = [
    ['session_to_identified', row.session_to_identified, pf.session_to_identified],
    ['identified_to_registered', row.identified_to_registered, pf.identified_to_registered],
    ['registered_to_confirmed', row.registered_to_confirmed, pf.registered_to_confirmed],
  ];
  if (attendedKnown) stages.push(['confirmed_to_attended', row.confirmed_to_attended, pf.confirmed_to_attended]);
  const outcome = attendedKnown ? row.verified_attendees : row.confirmed;
  let best: Bottleneck | null = null;
  for (const [stage, own, bench] of stages) {
    if (own == null || bench == null || own <= 0) continue;
    if (own >= bench * 0.95) continue; // within 5% of the portfolio rate: not a bottleneck
    const upside = outcome * (bench / own - 1);
    if (!best || upside > best.upside) best = { stage, label: STAGE_LABEL[stage], own, benchmark: bench, upside, upside_unit: attendedKnown ? 'verified attendees' : 'confirmed registrations' };
  }
  return best;
}

// ---------------------------------------------------------------------------------------------
// Scale / change / hold / stop
// ---------------------------------------------------------------------------------------------
export type Verdict = 'scale' | 'change' | 'hold' | 'stop';

export interface Recommendation {
  campaign_id: string;
  campaign_name: string;
  channel: string | null;
  owner_id: string | null;
  owner_name: string | null;
  verdict: Verdict;
  confidence: 'high' | 'medium' | 'low';
  headline: string;
  rule: string;
  reasons: string[];
  actions: string[];
  evidence: Array<{ label: string; value: string }>;
  bottleneck: Bottleneck | null;
  efficiency_index: number | null;
  quality_flag: boolean;
  phase: Phase;
}

export function getRecommendations(db: Db, asOf?: string | null, thresholds?: Thresholds): { phase: Phase; as_of_date: string; portfolio: Portfolio; thresholds: Thresholds; outcome_unit: string; items: Recommendation[] } {
  return db.withAsOf(asOf, () => {
    const t = thresholds ?? getThresholds(db);
    const date = db.getAsOf();
    const k = getKpis(db);
    const rows = getCampaignFunnel(db);
    const attendedKnown = k.phase !== 'pre_event';
    const pf = getPortfolio(rows, attendedKnown);
    const outcomeTotal = attendedKnown ? pf.attendees : pf.confirmed;
    const outcomeUnit = attendedKnown ? 'verified attendees' : 'confirmed registrations';
    const backlog = getBacklog(db, null, t.staleInterestedDays);

    const items: Recommendation[] = rows.map((r) => {
      const outcome = attendedKnown ? r.verified_attendees : r.confirmed;
      const spendShare = ratio(Math.max(0, r.spend_inr), pf.spend);
      const outcomeShare = ratio(outcome, outcomeTotal);
      const eff = spendShare && outcomeShare != null ? outcomeShare / spendShare : null;
      const cpo = ratio(r.spend_inr, outcome);
      const pfCpo = attendedKnown ? pf.cost_per_attendee : pf.cost_per_confirmed;
      const lowIntent = r.programme_download_rate != null && pf.programme_download_rate != null && r.programme_download_rate < pf.programme_download_rate * t.lowIntentRatio;
      const highCancel = r.cancel_rate != null && pf.cancel_rate != null && pf.cancel_rate > 0 && r.cancel_rate > pf.cancel_rate * t.highCancelMultiple;
      const bottleneck = findBottleneck(r, pf, attendedKnown);
      const reasons: string[] = [];
      const actions: string[] = [];
      let verdict: Verdict = 'hold';
      let rule = '';
      let confidence: Recommendation['confidence'] = 'medium';
      let qualityFlag = false;

      const effTxt = eff == null ? 'n/a' : `${eff.toFixed(2)}×`;
      const shareTxt = `${fmtPct(outcomeShare)} of ${outcomeUnit} on ${fmtPct(spendShare)} of spend`;

      if (r.registrations < t.minRegistrations) {
        verdict = 'hold';
        confidence = 'low';
        rule = `Fewer than ${t.minRegistrations} registrations: not enough evidence for a verdict.`;
        reasons.push(`Only ${fmtInt(r.registrations)} registration(s) so far.`);
        actions.push('Keep running at the current level until the sample is large enough to judge.');
      } else if (attendedKnown) {
        const show = r.show_rate ?? 0;
        qualityFlag = show < t.stopMaxShowRate;
        if (eff != null && eff <= t.stopMaxEfficiency && show < t.stopMaxShowRate) {
          verdict = 'stop';
          confidence = 'high';
          rule = `Efficiency ≤ ${t.stopMaxEfficiency}× AND show rate < ${fmtPct(t.stopMaxShowRate, 0)}.`;
        } else if (eff != null && eff >= t.scaleMinEfficiency && show >= t.scaleMinShowRate) {
          verdict = 'scale';
          confidence = 'high';
          rule = `Efficiency ≥ ${t.scaleMinEfficiency}× AND show rate ≥ ${fmtPct(t.scaleMinShowRate, 0)}.`;
        } else if (show < t.stopMaxShowRate || (eff != null && eff < 0.8)) {
          verdict = 'change';
          rule = `Show rate < ${fmtPct(t.stopMaxShowRate, 0)} or efficiency < 0.8×, but not both stop conditions.`;
        } else {
          verdict = 'hold';
          rule = 'Between the scale and stop thresholds.';
        }
        reasons.push(`${shareTxt} (efficiency ${effTxt}).`);
        reasons.push(`Show rate ${fmtPct(r.show_rate)} vs portfolio ${fmtPct(pf.show_rate)}; ${fmtInr(cpo)} per verified attendee vs ${fmtInr(pfCpo)} blended.`);
      } else {
        qualityFlag = lowIntent || highCancel;
        if (eff != null && eff <= t.stopMaxEfficiency && qualityFlag) {
          verdict = 'stop';
          rule = `Efficiency ≤ ${t.stopMaxEfficiency}× AND a pre-event quality flag (low intent or high cancellations).`;
        } else if (eff != null && eff >= t.scaleMinEfficiency && !qualityFlag) {
          verdict = 'scale';
          rule = `Efficiency ≥ ${t.scaleMinEfficiency}× with no quality flag.`;
        } else if (qualityFlag || (eff != null && eff < 0.8)) {
          verdict = 'change';
          rule = 'Quality flag raised or efficiency < 0.8×.';
        } else {
          verdict = 'hold';
          rule = 'Between the scale and stop thresholds.';
        }
        confidence = verdict === 'hold' ? 'medium' : 'medium';
        reasons.push(`${shareTxt} (efficiency ${effTxt}).`);
        reasons.push(`${fmtInr(cpo)} per confirmed registration vs ${fmtInr(pfCpo)} blended. Attendance is not observable yet, so quality is judged on intent proxies.`);
        if (lowIntent) reasons.push(`Low-intent flag: only ${fmtPct(r.programme_download_rate)} of registrants downloaded the programme vs ${fmtPct(pf.programme_download_rate)} portfolio.`);
        if (highCancel) reasons.push(`Cancellation flag: ${fmtPct(r.cancel_rate)} cancelled vs ${fmtPct(pf.cancel_rate)} portfolio.`);
      }

      if (bottleneck) reasons.push(`Bottleneck: ${bottleneck.label} at ${fmtPct(bottleneck.own)} vs ${fmtPct(bottleneck.benchmark)} portfolio (≈ +${fmtInt(bottleneck.upside)} ${bottleneck.upside_unit} if matched).`);

      // Action templates (filled with this campaign's numbers).
      const paidLike = r.channel === 'paid_social' || r.channel === 'creators';
      if (verdict === 'scale') {
        actions.push(`Give ${r.campaign_name} the next rupee: it converts spend into ${outcomeUnit} at ${fmtInr(cpo)} each vs ${fmtInr(pfCpo)} blended.`);
        if (r.channel === 'organic') actions.push('Organic is not budget-elastic: invest in content / SEO pages rather than media spend.');
        else actions.push('Scale in steps (+25% a week) and stop scaling if cost per outcome rises more than 30% - capacity here is people, not money.');
      } else if (verdict === 'stop') {
        actions.push(`Stop new spend on ${r.campaign_name}; redirect the remaining budget to campaigns above ${t.scaleMinEfficiency}× efficiency.`);
        if (paidLike) actions.push(`Keep only a small retargeting budget aimed at the ${fmtInt(backlog.form_abandoners)} identified form-abandoners, paid on confirmed registrations.`);
      } else if (verdict === 'change') {
        if (bottleneck?.stage === 'confirmed_to_attended' || qualityFlag)
          actions.push('Fix intent before buying more volume: require programme view / RSVP confirmation, send T-7 / T-1 reminders, and judge this campaign on show rate, not registrations.');
        if (bottleneck?.stage === 'session_to_identified') actions.push('Landing page loses visitors before they identify themselves: test a shorter lead-capture step.');
        if (bottleneck?.stage === 'identified_to_registered') actions.push('Identified people stall before registering: shorten the form and follow up form-abandoners within 24 hours.');
        if (bottleneck?.stage === 'registered_to_confirmed') actions.push('Registrations are not being confirmed: clear the waitlist / pending queue for this campaign.');
        if (!actions.length) actions.push('Cap spend at the current level and run one creative / audience test before the next review.');
      } else {
        actions.push('Maintain. Re-check at the next weekly review.');
      }

      const headline =
        verdict === 'scale'
          ? `Scale: ${effTxt} efficiency${attendedKnown ? `, ${fmtPct(r.show_rate, 0)} show rate` : ''}`
          : verdict === 'stop'
            ? `Stop new spend: ${effTxt} efficiency${attendedKnown ? `, ${fmtPct(r.show_rate, 0)} show rate` : ', quality flag'}`
            : verdict === 'change'
              ? `Change: ${qualityFlag ? 'volume without intent' : 'under-delivering for its budget'}`
              : r.registrations < t.minRegistrations
                ? 'Hold: too little data'
                : 'Hold: performing near portfolio average';

      return {
        campaign_id: r.campaign_id,
        campaign_name: r.campaign_name,
        channel: r.channel,
        owner_id: r.owner_id,
        owner_name: r.owner_name,
        verdict,
        confidence,
        headline,
        rule,
        reasons,
        actions,
        evidence: [
          { label: 'Spend', value: fmtInr(r.spend_inr) },
          { label: 'Registrations', value: fmtInt(r.registrations) },
          { label: 'Confirmed', value: fmtInt(r.confirmed) },
          { label: attendedKnown ? 'Verified attendees' : 'Programme-download rate', value: attendedKnown ? fmtInt(r.verified_attendees) : fmtPct(r.programme_download_rate) },
          { label: attendedKnown ? 'Show rate' : 'Cancel rate', value: attendedKnown ? fmtPct(r.show_rate) : fmtPct(r.cancel_rate) },
          { label: `Cost per ${attendedKnown ? 'attendee' : 'confirmed'}`, value: fmtInr(cpo) },
          { label: 'Efficiency index', value: effTxt },
        ],
        bottleneck,
        efficiency_index: eff,
        quality_flag: qualityFlag,
        phase: k.phase,
      };
    });
    const order: Record<Verdict, number> = { stop: 0, change: 1, scale: 2, hold: 3 };
    items.sort((a, b) => order[a.verdict] - order[b.verdict] || (b.efficiency_index ?? 0) - (a.efficiency_index ?? 0));
    return { phase: k.phase, as_of_date: date, portfolio: pf, thresholds: t, outcome_unit: outcomeUnit, items };
  });
}

// ---------------------------------------------------------------------------------------------
// Budget reallocation what-if
// ---------------------------------------------------------------------------------------------
export interface ReallocationResult {
  as_of_date: string;
  outcome_unit: string;
  amount_inr: number;
  from: { campaign_id: string; campaign_name: string; cost_per_outcome: number | null; outcome_lost: number | null };
  to: { campaign_id: string; campaign_name: string; cost_per_outcome: number | null; outcome_gained_linear: number | null; outcome_gained_conservative: number | null };
  net_linear: number | null;
  net_conservative: number | null;
  diminishing_returns_factor: number;
  assumptions: string[];
}

export function simulateReallocation(db: Db, opts: { from: string; to: string; amount: number; asOf?: string | null; diminishingFactor?: number }): ReallocationResult {
  return db.withAsOf(opts.asOf, () => {
    const k = getKpis(db);
    const rows = getCampaignFunnel(db);
    const attendedKnown = k.phase !== 'pre_event';
    const unit = attendedKnown ? 'verified attendees' : 'confirmed registrations';
    const from = rows.find((r) => r.campaign_id === opts.from);
    const to = rows.find((r) => r.campaign_id === opts.to);
    if (!from || !to) throw new Error('Unknown campaign id. Use campaign ids such as C01.');
    const factor = opts.diminishingFactor ?? 0.7;
    const cpo = (r: CampaignRow) => (attendedKnown ? r.cost_per_verified_attendee_inr : r.cost_per_confirmed_inr);
    const cFrom = cpo(from);
    const cTo = cpo(to);
    const lost = cFrom && cFrom > 0 ? opts.amount / cFrom : null;
    const gained = cTo && cTo > 0 ? opts.amount / cTo : null;
    const conservative = gained == null ? null : gained * factor;
    return {
      as_of_date: db.getAsOf(),
      outcome_unit: unit,
      amount_inr: opts.amount,
      from: { campaign_id: from.campaign_id, campaign_name: from.campaign_name, cost_per_outcome: cFrom, outcome_lost: lost },
      to: { campaign_id: to.campaign_id, campaign_name: to.campaign_name, cost_per_outcome: cTo, outcome_gained_linear: gained, outcome_gained_conservative: conservative },
      net_linear: lost != null && gained != null ? gained - lost : null,
      net_conservative: lost != null && conservative != null ? conservative - lost : null,
      diminishing_returns_factor: factor,
      assumptions: [
        'Uses each campaign\'s AVERAGE cost per outcome to date as a stand-in for its marginal cost. That is an assumption: the data contains no experiment that measures marginal returns.',
        `Conservative case multiplies the gain by ${factor} to allow for diminishing returns when a peer-driven channel is pushed harder.`,
        'Campaign attribution is the recorded acquisition source; it shows association, not proven incremental attendance.',
      ],
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Gap bridge (where the missing attendees are)
// ---------------------------------------------------------------------------------------------
export interface GapBridge {
  as_of_date: string;
  phase: Phase;
  goal: number | null;
  actual: number;
  gap: number | null;
  items: Array<{ key: string; label: string; people: number; est_attendees: number; basis: string }>;
  recoverable_total: number;
}

export function getGapBridge(db: Db, asOf?: string | null): GapBridge {
  return db.withAsOf(asOf, () => {
    const k = getKpis(db);
    const t = getThresholds(db);
    const backlog = getBacklog(db, null, t.staleInterestedDays);
    const gate = getGateStats(db);
    const rows = getCampaignFunnel(db);
    const attendedKnown = k.phase !== 'pre_event';
    const pf = getPortfolio(rows, attendedKnown);
    const showConfirmed = attendedKnown ? (pf.confirmed_to_attended ?? 0) : (k.plan_implied_show_rate ?? 0);
    const showBasis = attendedKnown ? `observed confirmed → attended rate (${fmtPct(pf.confirmed_to_attended)})` : `plan-implied show rate (${fmtPct(k.plan_implied_show_rate)}), an assumption until gates open`;
    const items: GapBridge['items'] = [];
    if (backlog.waitlisted > 0)
      items.push({ key: 'waitlist', label: 'Waitlisted and never confirmed', people: backlog.waitlisted, est_attendees: backlog.waitlisted * showConfirmed, basis: `${fmtInt(backlog.waitlisted)} people × ${showBasis}` });
    if (backlog.stale_interested > 0)
      items.push({
        key: 'stale_interested',
        label: `Registered but unconfirmed for ${t.staleInterestedDays}+ days`,
        people: backlog.stale_interested,
        est_attendees: backlog.stale_interested * showConfirmed,
        basis: `${fmtInt(backlog.stale_interested)} people × ${showBasis}`,
      });
    if (attendedKnown) {
      if (gate.denied_only_people > 0)
        items.push({ key: 'denied', label: 'Turned away at the gate (denied, never admitted)', people: gate.denied_only_people, est_attendees: gate.denied_only_people, basis: 'They physically arrived; counted 1:1' });
      if (gate.pending_only_people > 0)
        items.push({ key: 'pending', label: 'Scans left pending / unverified', people: gate.pending_only_people, est_attendees: gate.pending_only_people, basis: 'They physically arrived; counted 1:1' });
      const median = [...rows].filter((r) => r.confirmed_to_attended != null && r.confirmed >= 30).map((r) => r.confirmed_to_attended as number).sort((a, b) => a - b);
      const med = median.length ? median[Math.floor(median.length / 2)] : null;
      if (med != null) {
        const lowShow = rows.filter((r) => r.confirmed >= 30 && r.confirmed_to_attended != null && r.confirmed_to_attended < med - 0.1);
        const people = lowShow.reduce((s, r) => s + (r.confirmed - r.verified_attendees), 0);
        const est = lowShow.reduce((s, r) => s + r.confirmed * (med - (r.confirmed_to_attended as number)), 0);
        if (lowShow.length)
          items.push({
            key: 'low_show',
            label: `No-shows in low-intent campaigns (${lowShow.map((r) => r.campaign_name).join(', ')})`,
            people,
            est_attendees: est,
            basis: `If their confirmed registrants had shown at the median campaign rate (${fmtPct(med)})`,
          });
      }
    }
    const gap = k.unique_external_visitors_goal == null ? null : k.unique_external_visitors_goal - k.verified_external_visitors;
    return {
      as_of_date: db.getAsOf(),
      phase: k.phase,
      goal: k.unique_external_visitors_goal,
      actual: k.verified_external_visitors,
      gap,
      items,
      recoverable_total: items.reduce((s, i) => s + i.est_attendees, 0),
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Diagnostic insights
// ---------------------------------------------------------------------------------------------
export type Severity = 'critical' | 'warning' | 'good' | 'info';
export interface SuggestedTask {
  title: string;
  description: string;
  campaign_id?: string | null;
  owner_id?: string | null;
  priority: 'high' | 'medium' | 'low';
  expected_impact?: string;
  due_in_days: number;
}
export interface Insight {
  id: string;
  severity: Severity;
  category: 'pace' | 'efficiency' | 'quality' | 'leak' | 'budget' | 'momentum' | 'gate' | 'data';
  title: string;
  detail: string;
  evidence: Array<{ label: string; value: string }>;
  campaign_id?: string | null;
  /** 'measured' = straight from records; 'estimate' = involves an assumption that is stated in the text */
  basis: 'measured' | 'estimate';
  task?: SuggestedTask;
}

export function getInsights(db: Db, asOf?: string | null): Insight[] {
  return db.withAsOf(asOf, () => {
    const out: Insight[] = [];
    const t = getThresholds(db);
    const date = db.getAsOf();
    const k: Kpis = getKpis(db);
    const rows = getCampaignFunnel(db);
    const attendedKnown = k.phase !== 'pre_event';
    const pf = getPortfolio(rows, attendedKnown);
    const backlog = getBacklog(db, null, t.staleInterestedDays);
    const proj = getProjection(db);
    const owner = (cid: string) => rows.find((r) => r.campaign_id === cid)?.owner_id ?? null;

    // 1. Goal pace / outcome
    if (k.phase === 'pre_event' && k.registration_goal) {
      const projPct = proj.projected_registrations.mid / k.registration_goal;
      const sev: Severity = projPct >= 1 ? 'good' : projPct >= 0.9 ? 'warning' : 'critical';
      out.push({
        id: 'pace-registrations',
        severity: sev,
        category: 'pace',
        title:
          projPct >= 1
            ? `On pace: projected ${fmtInt(proj.projected_registrations.mid)} registrations vs goal ${fmtInt(k.registration_goal)}`
            : `Behind pace: projected ${fmtInt(proj.projected_registrations.mid)} registrations vs goal ${fmtInt(k.registration_goal)} (${fmtPct(projPct, 0)})`,
        detail: `${fmtInt(k.external_registrations)} registered with ${fmtPct(k.time_elapsed, 0)} of the campaign elapsed. At the trailing 14-day rate of ${proj.reg_rate_14d.toFixed(1)}/day the campaign ends near ${fmtInt(proj.projected_registrations.mid)}; hitting the goal needs ${proj.required_daily_registrations == null ? 'n/a' : proj.required_daily_registrations.toFixed(1)}/day.`,
        evidence: [
          { label: 'Registered', value: fmtInt(k.external_registrations) },
          { label: 'Goal', value: fmtInt(k.registration_goal) },
          { label: '14-day rate', value: `${proj.reg_rate_14d.toFixed(1)}/day` },
          { label: 'Needed', value: proj.required_daily_registrations == null ? '—' : `${proj.required_daily_registrations.toFixed(1)}/day` },
        ],
        basis: 'estimate',
      });
    } else if (attendedKnown && k.unique_external_visitors_goal) {
      const gap = k.unique_external_visitors_goal - k.verified_external_visitors;
      out.push({
        id: 'outcome-visitors',
        severity: gap <= 0 ? 'good' : gap / k.unique_external_visitors_goal <= 0.1 ? 'warning' : 'critical',
        category: 'pace',
        title: gap <= 0 ? `Visitor goal met: ${fmtInt(k.verified_external_visitors)} verified vs ${fmtInt(k.unique_external_visitors_goal)}` : `${fmtInt(gap)} short of the visitor goal: ${fmtInt(k.verified_external_visitors)} of ${fmtInt(k.unique_external_visitors_goal)}`,
        detail: `${fmtInt(k.registered_visitors)} registered attendees + ${fmtInt(k.walk_in_visitors)} walk-ins. Registration → attendance was ${fmtPct(k.show_rate)}; the plan assumed ${fmtPct(k.plan_implied_show_rate)}. ${k.registration_goal && k.external_registrations < k.registration_goal ? `The shortfall is upstream: ${fmtInt(k.external_registrations)} registrations vs a goal of ${fmtInt(k.registration_goal)}.` : ''}`,
        evidence: [
          { label: 'Verified visitors', value: fmtInt(k.verified_external_visitors) },
          { label: 'Goal', value: fmtInt(k.unique_external_visitors_goal) },
          { label: 'Show rate', value: fmtPct(k.show_rate) },
          { label: 'Walk-ins', value: fmtInt(k.walk_in_visitors) },
        ],
        basis: 'measured',
      });
    }

    // 2. Waitlist leak
    if (backlog.waitlisted > 0) {
      const old = backlog.oldest_waitlist_days ?? 0;
      const sev: Severity = old > t.waitlistMaxDays ? (backlog.waitlisted >= 0.02 * Math.max(1, k.external_registrations) ? 'critical' : 'warning') : 'info';
      const est = backlog.waitlisted * (attendedKnown ? (pf.confirmed_to_attended ?? 0) : (k.plan_implied_show_rate ?? 0));
      out.push({
        id: 'leak-waitlist',
        severity: sev,
        category: 'leak',
        title: `${fmtInt(backlog.waitlisted)} people are stuck on the waitlist (oldest for ${fmtInt(old)} days)`,
        detail: `Waitlisted registrations are not being cleared: the oldest has waited since ${String(backlog.oldest_waitlisted_since).slice(0, 10)}. Confirming them is the cheapest attendance available, roughly ${fmtInt(est)} attendees at the ${attendedKnown ? 'observed' : 'plan-implied'} show rate, with no acquisition cost.`,
        evidence: [
          { label: 'Waitlisted', value: fmtInt(backlog.waitlisted) },
          { label: 'Oldest', value: `${fmtInt(old)} days` },
          { label: 'Est. attendees', value: `≈ ${fmtInt(est)}` },
        ],
        basis: 'estimate',
        task: {
          title: `Clear the waitlist: confirm ${fmtInt(backlog.waitlisted)} waitlisted registrations`,
          description: `As of ${date}, ${fmtInt(backlog.waitlisted)} external registrations are waitlisted; the oldest since ${String(backlog.oldest_waitlisted_since).slice(0, 10)}. Confirm them and set a ${t.waitlistMaxDays}-day waitlist SLA.`,
          priority: 'high',
          expected_impact: `≈ +${fmtInt(est)} verified attendees`,
          due_in_days: 2,
        },
      });
    }

    // 3. Stale unconfirmed
    if (backlog.stale_interested > 0) {
      out.push({
        id: 'leak-unconfirmed',
        severity: backlog.stale_interested >= 20 ? 'warning' : 'info',
        category: 'leak',
        title: `${fmtInt(backlog.stale_interested)} registrations unconfirmed for ${t.staleInterestedDays}+ days`,
        detail: `Typical confirmation happens within a few days of registering. These ${fmtInt(backlog.stale_interested)} registrations are still "interested" after ${t.staleInterestedDays} days and will not be admitted unless confirmed.`,
        evidence: [
          { label: 'Stale', value: fmtInt(backlog.stale_interested) },
          { label: 'All pending', value: fmtInt(backlog.pending_interested) },
        ],
        basis: 'measured',
        task: {
          title: `Chase ${fmtInt(backlog.stale_interested)} stale unconfirmed registrations`,
          description: `As of ${date}, ${fmtInt(backlog.stale_interested)} external registrations have been "interested" for ${t.staleInterestedDays}+ days without confirmation. Send a one-tap confirm message and call the top group leads.`,
          priority: 'medium',
          due_in_days: 3,
        },
      });
    }

    // 4. Quality: volume without attendance (post) / intent (pre)
    if (attendedKnown) {
      for (const r of rows) {
        if (r.registrations < t.minRegistrations || r.show_rate == null || pf.show_rate == null) continue;
        if (r.show_rate < t.stopMaxShowRate) {
          out.push({
            id: `quality-${r.campaign_id}`,
            severity: 'critical',
            category: 'quality',
            campaign_id: r.campaign_id,
            title: `${r.campaign_name}: ${fmtInt(r.registrations)} registrations but only ${fmtPct(r.show_rate, 0)} showed up`,
            detail: `${fmtInt(r.verified_attendees)} verified attendees for ${fmtInr(r.spend_inr)} = ${fmtInr(r.cost_per_verified_attendee_inr)} per attendee vs ${fmtInr(pf.cost_per_attendee)} blended. Judged on registrations it looks strong (${fmtPct(r.share_of_registrations, 0)} of all registrations); judged on attendance it took ${fmtPct(r.share_of_spend, 0)} of spend for ${fmtPct(r.share_of_attendees, 0)} of attendees.`,
            evidence: [
              { label: 'Show rate', value: fmtPct(r.show_rate) },
              { label: 'Portfolio', value: fmtPct(pf.show_rate) },
              { label: 'Cost / attendee', value: fmtInr(r.cost_per_verified_attendee_inr) },
              { label: 'Spend share', value: fmtPct(r.share_of_spend, 0) },
            ],
            basis: 'measured',
            task: {
              title: `Restructure ${r.campaign_name}: pay for attendance, not registrations`,
              description: `${r.campaign_name} converted ${fmtInt(r.registrations)} registrations into ${fmtInt(r.verified_attendees)} verified attendees (${fmtPct(r.show_rate)} show rate, ${fmtInr(r.cost_per_verified_attendee_inr)} each vs ${fmtInr(pf.cost_per_attendee)} blended). Stop cold prospecting, keep retargeting only, and add an RSVP + reminder step for this cohort.`,
              campaign_id: r.campaign_id,
              owner_id: r.owner_id,
              priority: 'high',
              expected_impact: `Frees up to ${fmtInr(r.spend_inr)} for channels at ≤ ${fmtInr(pf.cost_per_attendee)} per attendee`,
              due_in_days: 5,
            },
          });
        }
      }
    } else {
      for (const r of rows) {
        if (r.registrations < t.minRegistrations || r.programme_download_rate == null || pf.programme_download_rate == null) continue;
        if (r.programme_download_rate < pf.programme_download_rate * t.lowIntentRatio) {
          out.push({
            id: `intent-${r.campaign_id}`,
            severity: 'warning',
            category: 'quality',
            campaign_id: r.campaign_id,
            title: `${r.campaign_name}: registrations look low-intent (${fmtPct(r.programme_download_rate, 0)} downloaded the programme vs ${fmtPct(pf.programme_download_rate, 0)} portfolio)`,
            detail: `Attendance cannot be observed yet, so intent is read from behaviour. Only ${fmtPct(r.programme_download_rate)} of this campaign's ${fmtInt(r.registrations)} registrants downloaded the programme and ${fmtPct(r.cancel_rate)} have cancelled (portfolio ${fmtPct(pf.cancel_rate)}). Treat its registrations as worth less than the headline count until an RSVP signal proves otherwise.`,
            evidence: [
              { label: 'Programme downloads', value: fmtPct(r.programme_download_rate) },
              { label: 'Portfolio', value: fmtPct(pf.programme_download_rate) },
              { label: 'Cancel rate', value: fmtPct(r.cancel_rate) },
              { label: 'Spend', value: fmtInr(r.spend_inr) },
            ],
            basis: 'measured',
            task: {
              title: `Add an intent check to ${r.campaign_name} before spending more`,
              description: `As of ${date}, ${fmtPct(r.programme_download_rate)} of ${r.campaign_name} registrants downloaded the programme vs ${fmtPct(pf.programme_download_rate)} portfolio. Cap spend at the current level, send an "are you coming?" RSVP to this cohort and compare reply rates with other campaigns.`,
              campaign_id: r.campaign_id,
              owner_id: r.owner_id,
              priority: 'high',
              due_in_days: 4,
            },
          });
        }
      }
    }

    // 5. Best efficiency (scale candidates)
    const unit = attendedKnown ? 'verified attendee' : 'confirmed registration';
    const best = rows
      .filter((r) => r.registrations >= t.minRegistrations && (attendedKnown ? r.cost_per_verified_attendee_inr : r.cost_per_confirmed_inr) != null)
      .sort((a, b) => ((attendedKnown ? a.cost_per_verified_attendee_inr : a.cost_per_confirmed_inr) as number) - ((attendedKnown ? b.cost_per_verified_attendee_inr : b.cost_per_confirmed_inr) as number));
    if (best.length >= 2) {
      const top = best[0];
      const worst = best[best.length - 1];
      const cTop = (attendedKnown ? top.cost_per_verified_attendee_inr : top.cost_per_confirmed_inr) as number;
      const cWorst = (attendedKnown ? worst.cost_per_verified_attendee_inr : worst.cost_per_confirmed_inr) as number;
      if (cTop > 0 && cWorst / cTop >= 1.5) {
        out.push({
          id: 'efficiency-spread',
          severity: 'info',
          category: 'efficiency',
          title: `${(cWorst / cTop).toFixed(1)}× cost spread: ${top.campaign_name} ${fmtInr(cTop)} vs ${worst.campaign_name} ${fmtInr(cWorst)} per ${unit}`,
          detail: `The cheapest campaigns are peer-driven (${best
            .slice(0, 3)
            .map((r) => `${r.campaign_name} ${fmtInr((attendedKnown ? r.cost_per_verified_attendee_inr : r.cost_per_confirmed_inr) as number)}`)
            .join(', ')}). Averages are not marginal costs, so shift budget in steps and watch whether cost per ${unit} holds.`,
          evidence: best.slice(0, 4).map((r) => ({ label: r.campaign_name, value: fmtInr((attendedKnown ? r.cost_per_verified_attendee_inr : r.cost_per_confirmed_inr) as number) })),
          basis: 'measured',
        });
      }
    }

    // 6. Budget pacing
    if (k.marketing_budget_inr) {
      const util = k.budget_utilisation ?? 0;
      const gapPp = (util - k.time_elapsed) * 100;
      if (k.phase === 'pre_event') {
        const over = proj.projected_spend_inr > k.marketing_budget_inr;
        if (over || Math.abs(gapPp) > t.budgetPaceTolerancePp) {
          out.push({
            id: 'budget-pace',
            severity: over ? 'warning' : 'info',
            category: 'budget',
            title: over
              ? `Spend is on course to exceed budget: projected ${fmtInr(proj.projected_spend_inr)} vs ${fmtInr(k.marketing_budget_inr)}`
              : `Budget is ${gapPp > 0 ? 'ahead of' : 'behind'} time: ${fmtPct(util, 0)} spent with ${fmtPct(k.time_elapsed, 0)} of the campaign elapsed`,
            detail: `${fmtInr(k.marketing_spend_inr)} of ${fmtInr(k.marketing_budget_inr)} ("${k.target_version}") is spent. At the trailing 14-day rate of ${fmtInr(proj.spend_rate_14d)}/day, spend reaches about ${fmtInr(proj.projected_spend_inr)} by the event.`,
            evidence: [
              { label: 'Spent', value: fmtInr(k.marketing_spend_inr) },
              { label: 'Budget', value: fmtInr(k.marketing_budget_inr) },
              { label: 'Projected', value: fmtInr(proj.projected_spend_inr) },
            ],
            basis: 'estimate',
          });
        }
      } else {
        out.push({
          id: 'budget-final',
          severity: util > 1 ? 'warning' : 'info',
          category: 'budget',
          title: `${fmtPct(util, 0)} of budget used: ${fmtInr(k.marketing_spend_inr)} of ${fmtInr(k.marketing_budget_inr)}`,
          detail: `${fmtInr(k.budget_remaining_inr)} ${k.budget_remaining_inr != null && k.budget_remaining_inr < 0 ? 'over' : 'unspent'}. Blended cost per verified visitor is ${fmtInr(k.blended_cost_per_visitor_inr)} (all spend ÷ all verified external visitors, walk-ins included).`,
          evidence: [
            { label: 'Spent', value: fmtInr(k.marketing_spend_inr) },
            { label: 'Budget', value: fmtInr(k.marketing_budget_inr) },
            { label: 'Cost / visitor', value: fmtInr(k.blended_cost_per_visitor_inr) },
          ],
          basis: 'measured',
        });
      }
    }

    // 7. Momentum (pre-event only: registrations stop when the event starts)
    if (k.phase === 'pre_event') {
      const drv = getPeriodDrivers(db, date, 7);
      const tot = drv.total;
      if (tot.regs_previous > 0) {
        const change = tot.delta_regs / tot.regs_previous;
        const movers = [...drv.rows].sort((a, b) => Math.abs(b.delta_regs) - Math.abs(a.delta_regs));
        const top = movers[0];
        if (Math.abs(change) >= 0.1 && top) {
          out.push({
            id: 'momentum-wow',
            severity: change < -0.15 ? 'warning' : change > 0 ? 'good' : 'info',
            category: 'momentum',
            title: `Registrations ${change >= 0 ? 'up' : 'down'} ${fmtPct(Math.abs(change), 0)} week on week (${fmtInt(tot.regs_current)} vs ${fmtInt(tot.regs_previous)})`,
            detail: `Biggest mover: ${top.campaign_name} (${top.delta_regs >= 0 ? '+' : ''}${fmtInt(top.delta_regs)}), of which ${top.traffic_effect >= 0 ? '+' : ''}${fmtInt(top.traffic_effect)} from traffic and ${top.conversion_effect >= 0 ? '+' : ''}${fmtInt(top.conversion_effect)} from session → registration conversion.`,
            evidence: movers.slice(0, 3).map((m) => ({ label: m.campaign_name, value: `${m.delta_regs >= 0 ? '+' : ''}${fmtInt(m.delta_regs)}` })),
            campaign_id: top.campaign_id,
            basis: 'measured',
          });
        }
      }
    }

    // 8. Form abandonment
    if (backlog.form_abandoners >= 20) {
      out.push({
        id: 'leak-form-abandon',
        severity: 'info',
        category: 'leak',
        title: `${fmtInt(backlog.form_abandoners)} identified people started the form and never registered`,
        detail: `They are already identified (no new acquisition cost). The supplied nurture emails did not convert this group, so a different follow-up (WhatsApp, ambassador call, group invite) is the test worth running.`,
        evidence: [{ label: 'Form abandoners', value: fmtInt(backlog.form_abandoners) }],
        basis: 'measured',
        task: {
          title: `Recover ${fmtInt(backlog.form_abandoners)} form-abandoners with a non-email follow-up`,
          description: `As of ${date}, ${fmtInt(backlog.form_abandoners)} identified people started registration without completing it. Test a WhatsApp / ambassador follow-up against a hold-out.`,
          priority: 'medium',
          due_in_days: 5,
        },
      });
    }

    // 9. Nurture opt-outs
    const nurture = getNurtureStats(db);
    const totEmailed = nurture.reduce((s, n) => s + n.emailed_people, 0);
    const totOpt = nurture.reduce((s, n) => s + n.opted_out_people, 0);
    const pfOpt = ratio(totOpt, totEmailed);
    for (const n of nurture) {
      if (n.emailed_people >= 50 && n.opt_out_rate != null && pfOpt != null && n.opt_out_rate >= 0.2 && n.opt_out_rate > pfOpt * 1.3) {
        out.push({
          id: `nurture-optout-${n.campaign_id}`,
          severity: 'warning',
          category: 'quality',
          campaign_id: n.campaign_id,
          title: `${n.campaign_name}: ${fmtPct(n.opt_out_rate, 0)} of emailed people opted out (portfolio ${fmtPct(pfOpt, 0)})`,
          detail: `${fmtInt(n.opted_out_people)} of ${fmtInt(n.emailed_people)} people emailed under this campaign opted out. Opens (${fmtPct(n.open_rate, 0)}) look healthy, which is exactly why opens are a poor success measure here.`,
          evidence: [
            { label: 'Emailed', value: fmtInt(n.emailed_people) },
            { label: 'Opted out', value: fmtInt(n.opted_out_people) },
            { label: 'Open rate', value: fmtPct(n.open_rate, 0) },
          ],
          basis: 'measured',
          task: {
            title: `Reduce nurture pressure on ${n.campaign_name} leads`,
            description: `${fmtInt(n.opted_out_people)} of ${fmtInt(n.emailed_people)} emailed people opted out (${fmtPct(n.opt_out_rate)}). Cut frequency, and stop judging nurture by opens.`,
            campaign_id: n.campaign_id,
            owner_id: owner(n.campaign_id),
            priority: 'low',
            due_in_days: 7,
          },
        });
      }
    }

    // 10. Gate operations
    if (attendedKnown) {
      const gate = getGateStats(db);
      const lost = gate.denied_only_people + gate.pending_only_people;
      if (lost > 0) {
        out.push({
          id: 'gate-lost',
          severity: lost >= 30 ? 'warning' : 'info',
          category: 'gate',
          title: `${fmtInt(lost)} people reached the gate but were never verified as admitted`,
          detail: `${fmtInt(gate.denied_only_people)} were denied and never admitted; ${fmtInt(gate.pending_only_people)} have only pending / unverified scans. They are not counted as visitors. A resolution desk at the gate would have converted most of them.`,
          evidence: [
            { label: 'Denied only', value: fmtInt(gate.denied_only_people) },
            { label: 'Pending only', value: fmtInt(gate.pending_only_people) },
            { label: 'Denied then admitted', value: fmtInt(gate.denied_then_admitted_people) },
          ],
          basis: 'measured',
          task: {
            title: 'Set up a gate resolution desk and a pending-scan sweep',
            description: `${fmtInt(gate.denied_only_people)} people were denied and never admitted and ${fmtInt(gate.pending_only_people)} scans stayed pending. Staff a help desk at each gate and reconcile pending scans every hour.`,
            priority: 'medium',
            expected_impact: `≈ +${fmtInt(lost)} verified attendees`,
            due_in_days: 7,
          },
        });
      }
      if (gate.non_external_admitted_people > 0) {
        out.push({
          id: 'data-non-external',
          severity: 'info',
          category: 'data',
          title: `${fmtInt(gate.non_external_admitted_people)} admitted people are staff, internal or test records and are excluded`,
          detail: 'Visitor goals apply to distinct external people only. Counting every admitted scan would overstate attendance.',
          evidence: [{ label: 'Excluded people', value: fmtInt(gate.non_external_admitted_people) }],
          basis: 'measured',
        });
      }
    }

    const rank: Record<Severity, number> = { critical: 0, warning: 1, good: 2, info: 3 };
    return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
  });
}
