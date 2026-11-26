// Prints every number the slides and README quote, computed by the engine from the original workbook.
import { originalDb } from '../tests/helpers';
import { seedAppData } from '../src/data/seed';
import { getBacklog, getCampaignFunnel, getGateStats, getKpis, getNurtureStats, getEngagementSignals } from '../src/data/metrics';
import { getGapBridge, getPortfolio, getProjectionBacktest, getRecommendations } from '../src/data/insights';
import { BETS, CITY, NEXT_EDITION, betContributions, betScore, computePlan, defaultScenario, measure } from '../src/data/plan';

const { db } = await originalDb();
seedAppData(db);
const m = measure(db);
const base = computePlan(defaultScenario('base'), m);
const stretch = computePlan(defaultScenario('stretch'), m);
const capped = computePlan({ ...defaultScenario('base'), budgetCapInr: 600000 }, m);
const contrib = betContributions(base, stretch, m);
const fin = getCampaignFunnel(db, '2025-04-20');
const mar = getCampaignFunnel(db, '2025-03-14');
const pfMar = getPortfolio(mar, false);
const recMar = getRecommendations(db, '2025-03-14');
// Sensitivity of the base case: change one driver at a time, then all downside cases together.
const vary = (fn: (s: ReturnType<typeof defaultScenario>) => void) => {
  const sc = defaultScenario('base');
  fn(sc);
  return computePlan(sc, m).attendees;
};
const chan = (s: ReturnType<typeof defaultScenario>, id: string) => s.channels.find((c) => c.id === id)!;
const downs: Array<[string, string, (s: ReturnType<typeof defaultScenario>) => void]> = [
  ['colleges', 'Only 40 colleges sign (plan 60)', (s) => (chan(s, 'college_cup').units = 40)],
  ['ambassador_yield', 'Ambassadors bring 12 registrations each (plan 20)', (s) => (chan(s, 'ambassadors').yieldPerUnit = 12)],
  ['k', 'Squad Pass fails: k stays at the 2025 level of 0.14', (s) => (chan(s, 'squad_pass').referralK = m.referral_k ?? 0.14)],
  ['leaks', 'No leak is recovered at all', (s) => (s.leakRecovery = 0)],
  ['show', 'Every show rate is 10% worse than in 2025', (s) => s.channels.forEach((c) => (c.showRateOverride = (m.channels[c.id]?.show_rate ?? 0.7) * 0.9))],
];
const sensitivity = downs.map(([id, label, fn]) => ({ id, label, attendees: vary(fn), delta: vary(fn) - base.attendees }));
const floor = vary((s) => downs.forEach(([, , fn]) => fn(s)));

const out = {
  sensitivity,
  floor,
  city: CITY,
  edition: NEXT_EDITION,
  final: { kpis: getKpis(db, '2025-04-20'), campaigns: fin.map((r) => ({ id: r.campaign_id, name: r.campaign_name, spend: r.spend_inr, regs: r.registrations, confirmed: r.confirmed, att: r.verified_attendees, show: r.show_rate, cpa: r.cost_per_verified_attendee_inr, cpr: r.cost_per_registration_inr, share_spend: r.share_of_spend, share_att: r.share_of_attendees, dl: r.programme_download_rate })), gap: getGapBridge(db, '2025-04-20'), gate: getGateStats(db, '2025-04-20'), backlog: getBacklog(db, '2025-04-20') },
  mar14: {
    kpis: getKpis(db, '2025-03-14'),
    backlog: getBacklog(db, '2025-03-14'),
    portfolio_dl: pfMar.programme_download_rate,
    portfolio_cancel: pfMar.cancel_rate,
    campaigns: mar.map((r) => ({ id: r.campaign_id, name: r.campaign_name, spend: r.spend_inr, regs: r.registrations, confirmed: r.confirmed, dl: r.programme_download_rate, cancel: r.cancel_rate, cpc: r.cost_per_confirmed_inr })),
    verdicts: recMar.items.map((r) => ({ id: r.campaign_id, verdict: r.verdict, eff: r.efficiency_index, flag: r.quality_flag })),
  },
  nurture: getNurtureStats(db, '2025-04-20'),
  signals: getEngagementSignals(db, '2025-04-20'),
  backtest: getProjectionBacktest(db),
  measured: m,
  plan: Object.fromEntries(
    [
      ['base', base],
      ['stretch', stretch],
      ['capped6L', capped],
    ].map(([k, r]: any) => [k, { rows: r.rows.map((x: any) => ({ id: x.id, name: x.name, driver: x.driver, regs: x.registrations, show: x.show_rate, att: x.attendees_at_channel_rate, cpr: x.cost_per_registration, cost: x.cost, cpa: x.cost_per_attendee, cut: x.cut_by_budget })), reach: r.reach_unique_est, identified: r.identified, registrations: r.registrations, confirmed: r.confirmed, recovered: r.recovered_attendees, mix: r.show_rate_channel_mix, leak_pp: r.leak_recovery_pp, reminder_pp: r.reminder_lift_pp, show: r.show_rate_final, registered_attendees: r.registered_attendees, walk_ins: r.walk_ins, attendees: r.attendees, cost: r.total_cost, variable: r.variable_cost, fixed: r.fixed_cost, cpa: r.cost_per_attendee, multiple: r.multiple_of_2025, share: r.share_of_city_students, capacity: r.capacity }]),
  ),
  bets: BETS.map((b) => {
    const c = contrib.find((x) => x.bet_id === b.bet_id)!;
    return { id: b.bet_id, name: b.name, base: c.base, stretch: c.stretch, budget: b.budget_inr, pw: b.person_weeks, conf: b.confidence, score: betScore(c.base, b.confidence, b.budget_inr, b.person_weeks), score_stretch: betScore(c.stretch, b.confidence, b.budget_inr, b.person_weeks) };
  }),
};
console.log(JSON.stringify(out, (k, v) => (typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1e6) / 1e6 : v), 1));
