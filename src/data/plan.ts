/**
 * Next-edition growth model (CampusFest Bengaluru, 6-7 March 2027).
 *
 * Single source of truth for the numbers on the strategy slides, in the README and on the Plan page.
 * Structure: registrations are built bottom-up from capacity-backed drivers per channel; conversion and
 * cost rates are MEASURED from the 2025 records in the database (so if the data changes, the plan moves),
 * and every non-measured input is an explicit, editable assumption.
 */
import type { Db } from './db';
import { getSetting, setSetting } from './schema';
import { getCampaignFunnel, getEvent, getGateStats, getKpis, ratio } from './metrics';

// ---------------------------------------------------------------------------------------------
// Sourced facts (see README "Sources" for URLs and quotes)
// ---------------------------------------------------------------------------------------------
export const CITY = {
  name: 'Bengaluru',
  colleges: 1148, // AISHE 2023-24, Bengaluru Urban district: highest in India
  nextDistricts: [
    { name: 'Jaipur', colleges: 742 },
    { name: 'Pune', colleges: 517 },
    { name: 'Hyderabad', colleges: 465 },
  ],
  avgEnrolmentPerCollegeKarnataka: 433, // AISHE 2023-24 as reported by Deccan Herald, 9 Jul 2026
  /** ESTIMATE = colleges x state average enrolment per college. AISHE publishes no district enrolment. */
  estimatedStudents: 1148 * 433,
  largestLocalFestClaim: 40000, // BMSCE Utsav 2022, organiser claim, footfall over 3 days
  iitFlagshipClaims: '80,000 to 1.8 lakh', // Saarang / Mood Indigo / Rendezvous / Techfest organiser claims
};

export const NEXT_EDITION = {
  name: 'CampusFest Bengaluru 2027',
  startDate: '2027-03-06',
  endDate: '2027-03-07',
  campaignStart: '2026-11-30',
  registrationCloses: '2027-03-05',
  /** VTU odd-semester theory + practical exams (official tentative calendar): on-campus activation is not possible */
  examWindow: { start: '2027-01-04', end: '2027-02-20' },
  soundCutoff: '22:00',
};

// ---------------------------------------------------------------------------------------------
// Measured inputs (from the database)
// ---------------------------------------------------------------------------------------------
export interface MeasuredChannel {
  campaign_ids: string[];
  registrations: number;
  attendees: number;
  spend: number;
  show_rate: number | null;
  cost_per_registration: number | null;
  cost_per_attendee: number | null;
}
export interface Measured {
  as_of_date: string;
  channels: Record<string, MeasuredChannel>;
  total_registrations: number;
  total_registered_attendees: number;
  total_visitors: number;
  total_spend: number;
  show_rate: number | null;
  /** walk-ins as a share of registered attendees */
  walk_in_rate: number | null;
  /** referral registrations per non-referral registration (the 2025 "k") */
  referral_k: number | null;
  identified_to_registered: number | null;
  registered_to_confirmed: number | null;
  /** waitlisted + still-interested registrations as a share of registrations */
  unconfirmed_share: number;
  /** unconfirmed (waitlisted + still interested) registrations that would have attended at the confirmed show rate, as pp of registrations */
  unconfirmed_leak_pp: number;
  /** people who reached the gate but were never verified, as pp of registrations */
  gate_leak_pp: number;
  day1_share_of_visitors: number | null;
  both_days_share: number | null;
  /** busiest hour's admissions as a share of that day's verified external visitors */
  peak_hour_share: number | null;
  blended_cost_per_visitor: number | null;
}

/** Which source campaigns stand in for each plan channel. */
export const CHANNEL_ANALOGUES: Record<string, string[]> = {
  college_cup: ['C04'],
  ambassadors: ['C01'],
  community: ['C07'],
  organic: ['C06'],
  paid_creator: ['C02', 'C03'],
  squad_pass: ['C05'],
};

export function measure(db: Db): Measured {
  const ev = getEvent(db);
  const asOf = ev.history_end;
  const rows = getCampaignFunnel(db, asOf);
  const k = getKpis(db, asOf);
  const gate = getGateStats(db, asOf);
  const channels: Record<string, MeasuredChannel> = {};
  for (const [id, ids] of Object.entries(CHANNEL_ANALOGUES)) {
    const rs = rows.filter((r) => ids.includes(r.campaign_id));
    const registrations = rs.reduce((s, r) => s + r.registrations, 0);
    const attendees = rs.reduce((s, r) => s + r.verified_attendees, 0);
    const spend = rs.reduce((s, r) => s + r.spend_inr, 0);
    channels[id] = {
      campaign_ids: ids,
      registrations,
      attendees,
      spend,
      show_rate: ratio(attendees, registrations),
      cost_per_registration: ratio(spend, registrations),
      cost_per_attendee: ratio(spend, attendees),
    };
  }
  const referralRegs = channels.squad_pass.registrations;
  const confirmedShow = ratio(k.registered_visitors, k.confirmed_registrations) ?? 0;
  const unconfirmed = k.waitlisted_registrations + k.pending_interested_registrations;
  const gateLost = gate.denied_only_people + gate.pending_only_people;
  const day1 = gate.by_day[0]?.verified_external_visitors ?? null;
  const peak = gate.by_hour.reduce((m, h) => Math.max(m, h.admissions), 0);
  const peakDay = gate.by_hour.find((h) => h.admissions === peak)?.day;
  const peakDayVisitors = gate.by_day.find((d) => d.day === peakDay)?.verified_external_visitors ?? null;
  return {
    as_of_date: asOf,
    channels,
    total_registrations: k.external_registrations,
    total_registered_attendees: k.registered_visitors,
    total_visitors: k.verified_external_visitors,
    total_spend: k.marketing_spend_inr,
    show_rate: k.show_rate,
    walk_in_rate: ratio(k.walk_in_visitors, k.registered_visitors),
    referral_k: ratio(referralRegs, k.external_registrations - referralRegs),
    identified_to_registered: ratio(k.external_registrations, k.identified_via_campaigns),
    registered_to_confirmed: ratio(k.confirmed_registrations, k.external_registrations),
    unconfirmed_share: k.external_registrations ? unconfirmed / k.external_registrations : 0,
    unconfirmed_leak_pp: k.external_registrations ? ((unconfirmed * confirmedShow) / k.external_registrations) * 100 : 0,
    gate_leak_pp: k.external_registrations ? (gateLost / k.external_registrations) * 100 : 0,
    day1_share_of_visitors: ratio(day1, k.verified_external_visitors),
    both_days_share: ratio(gate.both_days_visitors, k.verified_external_visitors),
    peak_hour_share: ratio(peak, peakDayVisitors),
    blended_cost_per_visitor: k.blended_cost_per_visitor_inr,
  };
}

// ---------------------------------------------------------------------------------------------
// Scenario definition
// ---------------------------------------------------------------------------------------------
export interface PlanChannel {
  id: string;
  name: string;
  audience: string;
  /** how the driver reads; {units} and {yield} are substituted */
  driverTemplate: string;
  units: number;
  /** registrations produced per unit */
  yieldPerUnit: number;
  /** estimated students one unit can reach (assumption; used only for the reach line of the funnel) */
  reachPerUnit: number;
  /** referral channels are sized as k x all other registrations instead of units x yield */
  referralK?: number;
  /** null = use the measured 2025 show rate of the analogue campaign(s) */
  showRateOverride?: number | null;
  /** null = measured 2025 cost per registration x costUplift */
  costPerRegOverride?: number | null;
  why: string;
}

export interface PlanScenario {
  id: string;
  label: string;
  channels: PlanChannel[];
  /** multiplier on measured cost per registration for city scale-up */
  costUplift: number;
  /** share of the two measured operational leaks (unconfirmed registrations, gate failures) that is recovered, 0-1 */
  leakRecovery: number;
  /** extra show-rate lift in percentage points from RSVP / reminders / squad commitment (0 = no credit) */
  reminderLiftPp: number;
  /** null = measured 2025 walk-in rate */
  walkInRateOverride?: number | null;
  /** fixed programme cost that is not per-registration (show-up engine tooling, messaging, gate desk) */
  fixedCostInr: number;
  /** optional hard cap; when set, the most expensive attendees are cut first */
  budgetCapInr: number | null;
  /** gate assumption: verified scans one lane can process per hour */
  scansPerLanePerHour: number;
  /** venue assumption: safe number of people on site at once */
  venueConcurrentCapacity: number;
  /** assumption: share of a day's visitors on site at the evening peak */
  peakConcurrencyShare: number;
}

const ch = (
  id: string,
  name: string,
  audience: string,
  driverTemplate: string,
  units: number,
  yieldPerUnit: number,
  reachPerUnit: number,
  why: string,
  extra: Partial<PlanChannel> = {},
): PlanChannel => ({ id, name, audience, driverTemplate, units, yieldPerUnit, reachPerUnit, why, showRateOverride: null, costPerRegOverride: null, ...extra });

export function defaultScenario(kind: 'base' | 'stretch'): PlanScenario {
  const s = kind === 'stretch';
  return {
    id: kind,
    label: s ? 'Stretch' : 'Base',
    costUplift: 1.1,
    leakRecovery: s ? 0.8 : 0.6,
    reminderLiftPp: s ? 1 : 0,
    walkInRateOverride: null,
    fixedCostInr: s ? 100000 : 80000,
    budgetCapInr: null,
    scansPerLanePerHour: 600,
    venueConcurrentCapacity: 12000,
    peakConcurrencyShare: 0.6,
    channels: [
      ch(
        'college_cup',
        'College Cup (club contingents)',
        'Clubs, cultural teams and fest committees at the largest campuses',
        '{units} partner colleges × {yield} registrations',
        s ? 80 : 60,
        60,
        2500,
        'Best 2025 channel on quality: organised groups arrive together, so they show up. Capacity is people (2 partnership leads), not money.',
      ),
      ch(
        'ambassadors',
        'Ambassador flywheel (paid per verified check-in)',
        'Hostel / PG students reached peer-to-peer',
        '{units} ambassadors × {yield} registrations',
        s ? 200 : 160,
        s ? 22 : 20,
        300,
        'Second-largest 2025 source of verified attendees. Rewards move from registrations to verified check-ins to protect quality at 6x the headcount.',
      ),
      ch('community', 'Community groups (always-on)', 'Student interest communities and WhatsApp / Discord groups', '{units} communities × {yield} registrations', s ? 50 : 40, 25, 1000, 'High show rate, small volume. Kept always-on rather than treated as a bet.'),
      ch('organic', 'Organic and owned (always-on)', 'Students already searching for the event', '{units}× the 2025 volume of {yield}', s ? 4 : 3, 250, 0, 'Not budget-elastic. Grows with brand search as the other channels create demand.'),
      ch(
        'paid_creator',
        'Paid and creator, retargeting only',
        'Form-abandoners and look-alikes of confirmed registrants',
        '{yield} registrations, capped by budget',
        1,
        1200,
        60000,
        'Worst 2025 channels on attendance. Capped and restricted to warm audiences; no cold prospecting.',
      ),
      ch(
        'squad_pass',
        'Squad Pass (referral loop)',
        'Friend circles of people who already registered',
        'k = {k} referred registrations per other registration',
        0,
        0,
        0,
        'Lowest 2025 cost per attendee, but only 12.5% of registrations. A product loop (invite 3, unlock together at the gate) raises k without raising spend.',
        { referralK: s ? 0.35 : 0.2 },
      ),
    ],
  };
}

export function getScenario(db: Db, kind: 'base' | 'stretch' | 'custom'): PlanScenario {
  if (kind === 'custom') {
    const saved = getSetting<PlanScenario | null>(db, 'plan_custom', null);
    return saved ?? { ...defaultScenario('base'), id: 'custom', label: 'Custom' };
  }
  return defaultScenario(kind);
}
export function saveCustomScenario(db: Db, s: PlanScenario): void {
  setSetting(db, 'plan_custom', { ...s, id: 'custom', label: 'Custom' });
}

// ---------------------------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------------------------
export interface PlanRow {
  id: string;
  name: string;
  audience: string;
  driver: string;
  reach: number;
  registrations: number;
  show_rate: number;
  show_rate_source: 'measured 2025' | 'override';
  attendees_at_channel_rate: number;
  cost_per_registration: number;
  cost_source: 'measured 2025 x uplift' | 'override';
  cost: number;
  cost_per_attendee: number | null;
  measured_2025_registrations: number;
  measured_2025_attendees: number;
  cut_by_budget: number;
}
export interface PlanResult {
  scenario: PlanScenario;
  rows: PlanRow[];
  reach_gross: number;
  /** gross reach with a 30% overlap haircut between channels (assumption) */
  reach_unique_est: number;
  /** identified leads needed = registrations / measured identified -> registered rate */
  identified: number;
  /** attendees added by the Show-Up Engine (leak recovery + reminder lift), whole people */
  recovered_attendees: number;
  registrations: number;
  /** registrations x (measured confirm rate + recovered share of the unconfirmed backlog) */
  confirmed: number;
  show_rate_channel_mix: number;
  leak_recovery_pp: number;
  reminder_lift_pp: number;
  show_rate_final: number;
  registered_attendees: number;
  walk_in_rate: number;
  walk_ins: number;
  attendees: number;
  variable_cost: number;
  fixed_cost: number;
  total_cost: number;
  cost_per_attendee: number | null;
  multiple_of_2025: number | null;
  share_of_city_students: number;
  capacity: {
    day1_visitors: number;
    footfall_day_visits: number;
    peak_hour_admissions: number;
    lanes_needed: number;
    peak_concurrent: number;
    venue_capacity: number;
    venue_ok: boolean;
  };
  budget_cap_applied: boolean;
  notes: string[];
}

const fmtUnits = (n: number): string => (Number.isInteger(n) ? n.toLocaleString('en-IN') : n.toLocaleString('en-IN', { maximumFractionDigits: 1 }));

export function computePlan(scenario: PlanScenario, m: Measured): PlanResult {
  const sc: PlanScenario = { ...scenario, channels: scenario.channels.map((c) => ({ ...c })) };
  const notes: string[] = [];
  const cut: Record<string, number> = {};

  const build = (): { rows: PlanRow[]; variable: number } => {
    const nonReferral = sc.channels.filter((c) => c.referralK == null).reduce((s, c) => s + c.units * c.yieldPerUnit, 0);
    const rows = sc.channels.map((c): PlanRow => {
      const mc = m.channels[c.id];
      const registrations = c.referralK != null ? Math.round(c.referralK * nonReferral) : Math.round(c.units * c.yieldPerUnit);
      const show = c.showRateOverride ?? mc?.show_rate ?? m.show_rate ?? 0;
      const cpr = c.costPerRegOverride ?? (mc?.cost_per_registration ?? 0) * sc.costUplift;
      const attendees = Math.round(registrations * show); // people are whole numbers, so every table sums exactly
      const cost = registrations * cpr;
      return {
        id: c.id,
        name: c.name,
        audience: c.audience,
        driver:
          c.referralK != null
            ? `k = ${c.referralK.toFixed(2)} × ${Math.round(nonReferral).toLocaleString('en-IN')} other registrations`
            : c.driverTemplate.replace('{units}', fmtUnits(c.units)).replace('{yield}', fmtUnits(c.yieldPerUnit)),
        reach: c.units * c.reachPerUnit,
        registrations,
        show_rate: show,
        show_rate_source: c.showRateOverride != null ? 'override' : 'measured 2025',
        attendees_at_channel_rate: attendees,
        cost_per_registration: cpr,
        cost_source: c.costPerRegOverride != null ? 'override' : 'measured 2025 x uplift',
        cost,
        cost_per_attendee: attendees > 0 ? cost / attendees : null,
        measured_2025_registrations: mc?.registrations ?? 0,
        measured_2025_attendees: mc?.attendees ?? 0,
        cut_by_budget: cut[c.id] ?? 0,
      };
    });
    return { rows, variable: rows.reduce((s, r) => s + r.cost, 0) };
  };

  let { rows, variable } = build();
  let capApplied = false;
  if (sc.budgetCapInr != null && variable + sc.fixedCostInr > sc.budgetCapInr) {
    capApplied = true;
    // Cut the most expensive attendees first (highest cost per attendee), re-deriving referrals each step.
    for (let guard = 0; guard < 200 && variable + sc.fixedCostInr > sc.budgetCapInr; guard++) {
      const candidates = rows.filter((r) => sc.channels.find((c) => c.id === r.id)!.referralK == null && r.registrations > 0).sort((a, b) => (b.cost_per_attendee ?? 0) - (a.cost_per_attendee ?? 0));
      const worst = candidates[0];
      if (!worst) break;
      const c = sc.channels.find((x) => x.id === worst.id)!;
      const over = variable + sc.fixedCostInr - sc.budgetCapInr;
      // A registration removed here also removes k referral registrations at the referral channel's cost.
      const ref = sc.channels.find((x) => x.referralK != null);
      const refRow = rows.find((r) => r.id === ref?.id);
      const costPerRegAllIn = worst.cost_per_registration + (ref && refRow ? (ref.referralK ?? 0) * refRow.cost_per_registration : 0);
      const removeRegs = Math.min(worst.registrations, Math.ceil(over / Math.max(1, costPerRegAllIn)));
      const newRegs = worst.registrations - removeRegs;
      cut[c.id] = (cut[c.id] ?? 0) + removeRegs;
      if (c.units === 1 || c.yieldPerUnit === 0) c.yieldPerUnit = newRegs / Math.max(1, c.units);
      else c.units = newRegs / c.yieldPerUnit;
      ({ rows, variable } = build());
    }
    if (variable + sc.fixedCostInr > sc.budgetCapInr) notes.push('The fixed programme cost alone exceeds the budget cap.');
    else notes.push('Budget cap applied: registrations were removed from the channels with the highest cost per verified attendee first.');
  }

  const registrations = rows.reduce((s, r) => s + r.registrations, 0);
  const atChannelRate = rows.reduce((s, r) => s + r.attendees_at_channel_rate, 0);
  const mix = registrations ? atChannelRate / registrations : 0;
  const leakPp = (m.unconfirmed_leak_pp + m.gate_leak_pp) * sc.leakRecovery;
  const targetShow = Math.min(0.95, mix + (leakPp + sc.reminderLiftPp) / 100);
  const recovered = Math.round(registrations * (targetShow - mix));
  const registeredAttendees = atChannelRate + recovered;
  const finalShow = registrations ? registeredAttendees / registrations : 0;
  const walkInRate = sc.walkInRateOverride ?? m.walk_in_rate ?? 0;
  const walkIns = Math.round(registeredAttendees * walkInRate);
  const attendees = registeredAttendees + walkIns;
  const total = variable + sc.fixedCostInr;
  const day1 = attendees * (m.day1_share_of_visitors ?? 0.7);
  const footfall = attendees * (1 + (m.both_days_share ?? 0.35));
  const peakHour = day1 * (m.peak_hour_share ?? 0.28);
  const peakConcurrent = day1 * sc.peakConcurrencyShare;
  const reachGross = rows.reduce((s, r) => s + r.reach, 0);
  return {
    scenario: sc,
    rows,
    reach_gross: reachGross,
    reach_unique_est: reachGross * 0.7,
    identified: m.identified_to_registered ? Math.round(registrations / m.identified_to_registered) : registrations,
    recovered_attendees: recovered,
    registrations,
    confirmed: Math.round(registrations * Math.min(1, (m.registered_to_confirmed ?? 0.9) + m.unconfirmed_share * sc.leakRecovery)),
    show_rate_channel_mix: mix,
    leak_recovery_pp: leakPp,
    reminder_lift_pp: sc.reminderLiftPp,
    show_rate_final: finalShow,
    registered_attendees: registeredAttendees,
    walk_in_rate: walkInRate,
    walk_ins: walkIns,
    attendees,
    variable_cost: variable,
    fixed_cost: sc.fixedCostInr,
    total_cost: total,
    cost_per_attendee: attendees > 0 ? total / attendees : null,
    multiple_of_2025: m.total_visitors ? attendees / m.total_visitors : null,
    share_of_city_students: attendees / CITY.estimatedStudents,
    capacity: {
      day1_visitors: day1,
      footfall_day_visits: footfall,
      peak_hour_admissions: peakHour,
      lanes_needed: Math.ceil(peakHour / sc.scansPerLanePerHour),
      peak_concurrent: peakConcurrent,
      venue_capacity: sc.venueConcurrentCapacity,
      venue_ok: peakConcurrent <= sc.venueConcurrentCapacity,
    },
    budget_cap_applied: capApplied,
    notes,
  };
}

// ---------------------------------------------------------------------------------------------
// The five bets (slide 2 and 3). Stored in the `bets` table so the team can edit them in the app.
// ---------------------------------------------------------------------------------------------
export type Stance = 'double_down' | 'invest' | 'test' | 'deprioritize' | 'reject';
export interface BetSeed {
  bet_id: string;
  name: string;
  thesis: string;
  stance: Stance;
  plan_channel: string | null;
  linked_campaign_ids: string[];
  budget_inr: number;
  person_weeks: number;
  confidence: number;
  timeline: string;
  test_design: string;
  kpis: string;
  critical_variable: string;
  biggest_risk: string;
  early_signal: string;
  scale_rule: string;
  change_rule: string;
  stop_rule: string;
  action_if_changes: string;
  owner_id: string;
}

/** Loaded cost of one person-week of core-team time, used only to compare bets on a common scale (assumption). */
export const PERSON_WEEK_COST_INR = 15000;

export const BETS: BetSeed[] = [
  {
    bet_id: 'B1',
    name: 'College Cup',
    thesis:
      'Turn the festival into an inter-college league. Clubs register as contingents; every verified check-in scores a point for their college on a public leaderboard. Groups that travel together show up: College Partnerships had the best 2025 show rate.',
    stance: 'double_down',
    plan_channel: 'college_cup',
    linked_campaign_ids: ['C04'],
    budget_inr: 273000,
    person_weeks: 16,
    confidence: 0.75,
    timeline: 'Wk 1-2 pilot 10 colleges · Wk 3-5 sign 40 before VTU exams (4 Jan) · Wk 12-14 post-exam activation to 60',
    test_design: 'Pilot: 10 colleges for 14 days. Half get a club-captain kit + leaderboard, half a poster-only partnership. Compare registrations per college.',
    kpis: 'Colleges signed / week · registrations per college · contingent confirmation rate · programme-download rate',
    critical_variable: 'Registrations per signed college (plan: 60)',
    biggest_risk: 'Paper partnerships: a college signs but no club mobilises; exam window freezes campuses from 4 Jan to 20 Feb',
    early_signal: 'Day-14 registrations per pilot college; programme-download rate of the contingent',
    scale_rule: '≥ 45 registrations per college at day 14 and cost per confirmed ≤ ₹90: sign the next 20',
    change_rule: '25-45 per college: move from committee MoUs to club-level captains and re-cut the prize pool',
    stop_rule: '< 25 per college after 3 weeks: stop adding colleges, concentrate on the top 20 campuses',
    action_if_changes: 'Reassign partnership leads to the best-converting campuses; move unspent prize budget to Squad Pass perks',
    owner_id: 'T03',
  },
  {
    bet_id: 'B2',
    name: 'Squad Pass',
    thesis:
      'A referral loop built into the product: register, invite three friends, and the whole squad unlocks the fast lane and a Day-2 +1 only when all of them are verified at the gate. The reward is tied to attendance, so it buys show-ups, not sign-ups.',
    stance: 'double_down',
    plan_channel: 'squad_pass',
    linked_campaign_ids: ['C05'],
    budget_inr: 116000,
    person_weeks: 6,
    confidence: 0.55,
    timeline: 'Wk 1-2 build + A/B · Wk 3 roll out if k clears · runs to registration close (5 Mar)',
    test_design: 'A/B on the confirmation page: 50% see the squad invite, 50% a plain share link. Primary metric: referred registrations per registrant (k) at day 14.',
    kpis: 'Invites sent per registrant · k (referred registrations per other registration) · squad completion rate · squad show rate',
    critical_variable: 'k: referred registrations per other registration (2025: 0.14; plan 0.20 base, 0.35 stretch)',
    biggest_risk: 'Perk is not valued, so invites do not convert; self-referral gaming of the unlock',
    early_signal: 'Invites sent per registrant in the first 7 days; k in the A/B at day 14',
    scale_rule: 'k ≥ 0.25 in the treatment arm: roll out to 100% and add perk inventory',
    change_rule: 'k 0.12-0.25: swap the incentive (fast lane → merch or pro-night zone) and re-test for 7 days',
    stop_rule: 'k < 0.12 after two incentive iterations: revert to a plain referral link',
    action_if_changes: 'Redirect perk budget to College Cup prizes; keep the squad check-in logic for the gate',
    owner_id: 'T06',
  },
  {
    bet_id: 'B3',
    name: 'Show-Up Engine',
    thesis:
      'The cheapest attendee is one who already registered. Confirm every registration within 72 hours, clear the waitlist daily, send a WhatsApp QR pass with RSVP and T-7 / T-3 / T-1 nudges, and staff a gate resolution desk. In 2025, 117 registrations were never confirmed and 60 people reached the gate without being verified.',
    stance: 'double_down',
    plan_channel: null,
    linked_campaign_ids: [],
    budget_inr: 80000,
    person_weeks: 6,
    confidence: 0.85,
    timeline: 'Wk 1-3 build · live from Wk 3 · RSVP wave from T-7 (27 Feb) · gate desk on 6-7 Mar',
    test_design: 'Randomised 10% hold-out receives the plain confirmation only. Read-outs: RSVP reply rate (pre-event), verified show rate (event).',
    kpis: 'Confirmed within 72h · waitlist age · RSVP-yes rate at T-7 · opt-out rate · confirmed → attended · gate denials resolved',
    critical_variable: 'Confirmed → attended rate (2025: 77.0%) and share of registrations confirmed (2025: 89.3%)',
    biggest_risk: 'Message fatigue: 26% of people emailed under Paid Social opted out in 2025',
    early_signal: 'Share confirmed within 72h; oldest waitlist age; RSVP-yes rate at T-7 by channel',
    scale_rule: 'Confirmed within 72h ≥ 95% and opt-out ≤ 5%: extend RSVP to every channel and add the T-1 route nudge',
    change_rule: 'Opt-out 5-10% or RSVP-yes < 60%: cut to two messages and change the copy',
    stop_rule: 'Any message variant with opt-out > 10% is switched off the same day (the engine itself is not optional)',
    action_if_changes: 'Low RSVP-yes in a channel triggers a budget review of that channel before the event, not after',
    owner_id: 'T06',
  },
  {
    bet_id: 'B4',
    name: 'Ambassador Flywheel',
    thesis:
      'Scale the ambassador network from a hand-run programme to 160 ambassadors with personal QR links and a live leaderboard, and pay rewards per verified check-in instead of per registration.',
    stance: 'invest',
    plan_channel: 'ambassadors',
    linked_campaign_ids: ['C01'],
    budget_inr: 284000,
    person_weeks: 14,
    confidence: 0.7,
    timeline: 'Wk 1-2 cohort 1 (30) · Wk 3-5 cohort 2 (to 100) · Wk 12-13 cohort 3 (to 160) after exams',
    test_design: 'Cohort 1 split: half paid per registration (2025 model), half per verified check-in. Compare programme-download and RSVP-yes rates of their registrants.',
    kpis: 'Active ambassadors (≥ 3 registrations) · registrations per active ambassador per week · programme-download rate · verified check-ins per ambassador',
    critical_variable: 'Share of ambassadors who activate, and registrations per active ambassador (plan: 20)',
    biggest_risk: 'Recruiting is easy, activation is not; junk registrations if the reward is paid on sign-ups',
    early_signal: 'Week-2 activation rate of cohort 1; registrations per active ambassador per week',
    scale_rule: 'Activation ≥ 60% and ≥ 2.5 registrations per active ambassador per week: recruit the next cohort',
    change_rule: 'Activation 40-60%: re-onboard, replace the bottom 30%, add regional captains',
    stop_rule: 'Activation < 40% after two cohorts: freeze recruiting and move the budget to College Cup',
    action_if_changes: 'Freeze cohort 3 and reassign captains to the highest-yield campuses',
    owner_id: 'T03',
  },
  {
    bet_id: 'B5',
    name: 'Paid + Creator Reach',
    thesis:
      'In 2025 paid social and creators took 55% of spend for 27% of attendees and showed at 50%. Keep them only as a retargeting layer for form-abandoners and look-alikes of confirmed registrants, with creator deals paid per verified attendee code.',
    stance: 'deprioritize',
    plan_channel: 'paid_creator',
    linked_campaign_ids: ['C02', 'C03'],
    budget_inr: 195000,
    person_weeks: 3,
    confidence: 0.5,
    timeline: 'Wk 3 onward, weekly budget release · line-up drops at T-6 wk, T-3 wk, T-1 wk',
    test_design: 'Weekly geo / audience split: retargeting vs a small cold-prospecting cell. Judge on cost per RSVP-yes, never on registrations.',
    kpis: 'Cost per confirmed registration · programme-download rate vs portfolio · RSVP-yes rate · cost per verified attendee',
    critical_variable: 'Intent of the registrations bought (2025 show rate: 50%)',
    biggest_risk: 'Buying registrations that do not attend: looks good on the registration chart until event day',
    early_signal: 'Programme-download rate of paid registrants vs portfolio (2025: 26% vs 54%)',
    scale_rule: 'Only if RSVP-yes ≥ 60% and cost per RSVP-yes ≤ ₹200: release up to ₹50k more',
    change_rule: 'Programme-download rate < 0.7× portfolio: swap audience and creative, hold spend flat',
    stop_rule: 'Efficiency ≤ 0.6× with the low-intent flag at two consecutive weekly reviews: stop and reallocate to B1-B3',
    action_if_changes: 'Released budget goes to the bet with the best cost per confirmed registration that week',
    owner_id: 'T04',
  },
];

export const REJECTED_IDEAS: Array<{ name: string; why: string }> = [
  { name: 'Cold paid prospecting at scale', why: '2025: ₹274-337 per verified attendee and a 50% show rate, versus ₹69-108 and 75-86% for peer channels.' },
  { name: 'Mass nurture email', why: 'None of the 700 emailed leads who had not registered went on to register, and opens did not predict attendance (68.9% vs 68.7% show).' },
  { name: 'Headliner arms race', why: 'One celebrity act costs more than the whole growth budget, concentrates arrivals into one evening peak and runs into the 10 pm sound cut-off.' },
  { name: 'Paid entry for everyone', why: 'A ticket price would raise show rate but shrink the top of the funnel for students; only a small commitment test on the pro-night zone is worth running.' },
];

/** Incremental verified attendees of each bet versus repeating the 2025 playbook (channel output minus the 2025 analogue). */
export function betContributions(base: PlanResult, stretch: PlanResult, m: Measured): Array<{ bet_id: string; base: number; stretch: number; base_total: number; stretch_total: number }> {
  const chan = (res: PlanResult, id: string) => res.rows.find((r) => r.id === id)?.attendees_at_channel_rate ?? 0;
  const engine = (res: PlanResult) => res.recovered_attendees;
  return BETS.map((b) => {
    if (b.plan_channel) {
      const prev = m.channels[b.plan_channel]?.attendees ?? 0;
      return { bet_id: b.bet_id, base: chan(base, b.plan_channel) - prev, stretch: chan(stretch, b.plan_channel) - prev, base_total: chan(base, b.plan_channel), stretch_total: chan(stretch, b.plan_channel) };
    }
    return { bet_id: b.bet_id, base: engine(base), stretch: engine(stretch), base_total: engine(base), stretch_total: engine(stretch) };
  });
}

/** Prioritisation score: risk-adjusted incremental attendees per ₹1 lakh of cost-equivalent (cash + team time). */
export function betScore(incrementalAttendees: number, confidence: number, budgetInr: number, personWeeks: number): number {
  const costEq = (budgetInr + personWeeks * PERSON_WEEK_COST_INR) / 100000;
  return costEq > 0 ? (incrementalAttendees * confidence) / costEq : 0;
}
