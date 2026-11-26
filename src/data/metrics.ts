/**
 * Metrics engine. Every dashboard number and every copilot tool result is produced here,
 * from the asof_* views, so the UI and the AI can never disagree.
 *
 * Counting rules (from the dataset's "Read me" and field guide):
 *  - People are counted by stable person_id; only person_type = 'external' counts toward goals.
 *  - Registration status = latest history version effective on/before the selected end of day.
 *  - "Attended" = distinct external people with at least one admitted + verified check-in.
 *  - Anonymous activity (impressions, clicks, sessions, form starts) are EVENT counts, not people.
 */
import type { Db } from './db';

export interface EventInfo {
  event_name: string;
  history_start: string;
  history_end: string;
  event_starts_at: string;
  event_ends_at: string;
  event_start_date: string;
  event_end_date: string;
  timezone: string;
  currency: string;
  fictional: number;
  /** min / max dates that actually contain data (can extend beyond the declared history window after edits) */
  data_start: string;
  data_end: string;
}

export type Phase = 'pre_event' | 'event_live' | 'post_event';

export const addDays = (date: string, n: number): string => {
  const [y, m, d] = date.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
};
export const diffDays = (a: string, b: string): number => {
  const [ya, ma, da] = a.slice(0, 10).split('-').map(Number);
  const [yb, mb, db] = b.slice(0, 10).split('-').map(Number);
  return Math.round((Date.UTC(ya, ma - 1, da) - Date.UTC(yb, mb - 1, db)) / 86400000);
};
export const ratio = (num: number | null | undefined, den: number | null | undefined): number | null =>
  num == null || den == null || den === 0 ? null : num / den;

export function getEvent(db: Db): EventInfo {
  const e = db.get('SELECT * FROM event LIMIT 1') ?? {};
  const dataStart =
    db.scalar<string>(
      "SELECT MIN(d) FROM (SELECT MIN(activity_date) d FROM campaign_daily UNION ALL SELECT substr(MIN(first_seen_at),1,10) FROM people UNION ALL SELECT substr(MIN(registered_at),1,10) FROM registrations)",
    ) ?? '2025-01-15';
  const dataEnd =
    db.scalar<string>(
      "SELECT MAX(d) FROM (SELECT MAX(activity_date) d FROM campaign_daily UNION ALL SELECT substr(MAX(occurred_at),1,10) FROM checkins UNION ALL SELECT substr(MAX(effective_at),1,10) FROM registration_history)",
    ) ?? '2025-04-20';
  const starts = (e.event_starts_at as string) ?? `${dataEnd} 10:00:00`;
  const ends = (e.event_ends_at as string) ?? starts;
  const historyStart = (e.history_start as string) ?? dataStart;
  const historyEnd = (e.history_end as string) ?? dataEnd;
  return {
    event_name: (e.event_name as string) ?? 'Festival',
    history_start: historyStart < dataStart ? historyStart : dataStart,
    history_end: historyEnd > dataEnd ? historyEnd : dataEnd,
    event_starts_at: starts,
    event_ends_at: ends,
    event_start_date: starts.slice(0, 10),
    event_end_date: ends.slice(0, 10),
    timezone: (e.timezone as string) ?? 'Asia/Kolkata',
    currency: (e.currency as string) ?? 'INR',
    fictional: (e.fictional as number) ?? 1,
    data_start: dataStart,
    data_end: dataEnd,
  };
}

export function phaseFor(asOf: string, ev: EventInfo): Phase {
  if (asOf < ev.event_start_date) return 'pre_event';
  if (asOf < ev.event_end_date) return 'event_live';
  return 'post_event';
}

export interface Kpis {
  as_of_date: string;
  phase: Phase;
  target_version: string | null;
  identified_external_people: number;
  identified_via_campaigns: number;
  identified_external_people_goal: number | null;
  external_registrations: number;
  registration_goal: number | null;
  confirmed_registrations: number;
  pending_interested_registrations: number;
  waitlisted_registrations: number;
  cancelled_registrations: number;
  active_registrations: number;
  verified_external_visitors: number;
  registered_visitors: number;
  walk_in_visitors: number;
  unique_external_visitors_goal: number | null;
  marketing_spend_inr: number;
  marketing_budget_inr: number | null;
  // derived
  budget_remaining_inr: number | null;
  budget_utilisation: number | null;
  identified_goal_attainment: number | null;
  registration_goal_attainment: number | null;
  visitor_goal_attainment: number | null;
  /** visitors goal / registration goal for the target version in force: the plan's own show-rate assumption */
  plan_implied_show_rate: number | null;
  /** verified registered visitors / external registrations (observable only once gates open) */
  show_rate: number | null;
  /** verified registered visitors / confirmed registrations */
  confirmed_show_rate: number | null;
  cost_per_registration_inr: number | null;
  cost_per_confirmed_inr: number | null;
  /** all marketing spend / all verified external visitors (walk-ins included) */
  blended_cost_per_visitor_inr: number | null;
  days_to_event: number;
  campaign_days_elapsed: number;
  campaign_days_total: number;
  time_elapsed: number;
}

export function getKpis(db: Db, asOf?: string | null): Kpis {
  return db.withAsOf(asOf, () => {
    const k = db.get('SELECT * FROM asof_kpis')!;
    const ev = getEvent(db);
    const date = k.as_of_date as string;
    const total = Math.max(1, diffDays(ev.event_start_date, ev.history_start));
    const elapsed = Math.min(total, Math.max(0, diffDays(date, ev.history_start)));
    const regs = k.external_registrations as number;
    const conf = k.confirmed_registrations as number;
    const phase = phaseFor(date, ev);
    const attendedKnown = phase !== 'pre_event';
    return {
      ...(k as any),
      phase,
      active_registrations: regs - (k.cancelled_registrations as number),
      budget_remaining_inr: k.marketing_budget_inr == null ? null : k.marketing_budget_inr - k.marketing_spend_inr,
      budget_utilisation: ratio(k.marketing_spend_inr, k.marketing_budget_inr),
      identified_goal_attainment: ratio(k.identified_external_people, k.identified_external_people_goal),
      registration_goal_attainment: ratio(regs, k.registration_goal),
      visitor_goal_attainment: ratio(k.verified_external_visitors, k.unique_external_visitors_goal),
      plan_implied_show_rate: ratio(k.unique_external_visitors_goal, k.registration_goal),
      show_rate: attendedKnown ? ratio(k.registered_visitors, regs) : null,
      confirmed_show_rate: attendedKnown ? ratio(k.registered_visitors, conf) : null,
      cost_per_registration_inr: ratio(k.marketing_spend_inr, regs),
      cost_per_confirmed_inr: ratio(k.marketing_spend_inr, conf),
      blended_cost_per_visitor_inr: attendedKnown ? ratio(k.marketing_spend_inr, k.verified_external_visitors) : null,
      days_to_event: diffDays(ev.event_start_date, date),
      campaign_days_elapsed: elapsed,
      campaign_days_total: total,
      time_elapsed: elapsed / total,
    } as Kpis;
  });
}

export interface CampaignRow {
  campaign_id: string;
  campaign_name: string;
  channel: string | null;
  owner_id: string | null;
  owner_name: string | null;
  status: string;
  spend_inr: number;
  impressions: number;
  clicks: number;
  reported_reach_sum: number;
  landing_sessions: number;
  anonymous_form_starts: number;
  identified_people: number;
  identified_form_starters: number;
  registrations: number;
  confirmed: number;
  cancelled: number;
  waitlisted: number;
  pending_interested: number;
  verified_attendees: number;
  registrants_with_programme_download: number;
  registrants_with_question: number;
  registrants_opted_out: number;
  first_activity_date: string | null;
  last_activity_date: string | null;
  // rates as fractions (0-1); null when the denominator is 0 or the stage is not observable yet
  ctr: number | null;
  click_to_session: number | null;
  session_to_identified: number | null;
  identified_to_registered: number | null;
  registered_to_confirmed: number | null;
  confirmed_to_attended: number | null;
  show_rate: number | null;
  cancel_rate: number | null;
  /** registrants who downloaded the programme / registrants. Observable before the event; tracks show rate closely. */
  programme_download_rate: number | null;
  question_rate: number | null;
  cost_per_session_inr: number | null;
  cost_per_identified_inr: number | null;
  cost_per_registration_inr: number | null;
  cost_per_confirmed_inr: number | null;
  cost_per_verified_attendee_inr: number | null;
  share_of_spend: number | null;
  share_of_registrations: number | null;
  share_of_attendees: number | null;
  /** share of outcome / share of spend. >1 = the campaign delivers more than its share of budget. */
  efficiency_index: number | null;
}

export function getCampaignFunnel(db: Db, asOf?: string | null): CampaignRow[] {
  return db.withAsOf(asOf, () => {
    const rows = db.all('SELECT * FROM asof_campaign_funnel ORDER BY campaign_id');
    const ev = getEvent(db);
    const attendedKnown = phaseFor(db.getAsOf(), ev) !== 'pre_event';
    const totSpend = rows.reduce((s, r) => s + Math.max(0, r.spend_inr), 0);
    const totRegs = rows.reduce((s, r) => s + r.registrations, 0);
    const totAtt = rows.reduce((s, r) => s + r.verified_attendees, 0);
    return rows.map((r) => {
      const shareSpend = ratio(Math.max(0, r.spend_inr), totSpend);
      const shareRegs = ratio(r.registrations, totRegs);
      const shareAtt = attendedKnown ? ratio(r.verified_attendees, totAtt) : null;
      const outcomeShare = attendedKnown ? shareAtt : shareRegs;
      return {
        campaign_id: r.campaign_id,
        campaign_name: r.campaign_name,
        channel: r.channel,
        owner_id: r.owner_id,
        owner_name: r.owner_name,
        status: r.status,
        spend_inr: r.spend_inr,
        impressions: r.impressions,
        clicks: r.clicks,
        reported_reach_sum: r.reported_reach_sum,
        landing_sessions: r.landing_sessions,
        anonymous_form_starts: r.anonymous_form_starts,
        identified_people: r.identified_people,
        identified_form_starters: r.identified_form_starters,
        registrations: r.registrations,
        confirmed: r.confirmed,
        cancelled: r.cancelled,
        waitlisted: r.waitlisted,
        pending_interested: r.pending_interested,
        verified_attendees: r.verified_attendees,
        registrants_with_programme_download: r.registrants_with_programme_download,
        registrants_with_question: r.registrants_with_question,
        registrants_opted_out: r.registrants_opted_out,
        first_activity_date: r.first_activity_date,
        last_activity_date: r.last_activity_date,
        ctr: ratio(r.clicks, r.impressions),
        click_to_session: ratio(r.landing_sessions, r.clicks),
        session_to_identified: ratio(r.identified_people, r.landing_sessions),
        identified_to_registered: ratio(r.registrations, r.identified_people),
        registered_to_confirmed: ratio(r.confirmed, r.registrations),
        confirmed_to_attended: attendedKnown ? ratio(r.verified_attendees, r.confirmed) : null,
        show_rate: attendedKnown ? ratio(r.verified_attendees, r.registrations) : null,
        cancel_rate: ratio(r.cancelled, r.registrations),
        programme_download_rate: ratio(r.registrants_with_programme_download, r.registrations),
        question_rate: ratio(r.registrants_with_question, r.registrations),
        cost_per_session_inr: ratio(r.spend_inr, r.landing_sessions),
        cost_per_identified_inr: ratio(r.spend_inr, r.identified_people),
        cost_per_registration_inr: ratio(r.spend_inr, r.registrations),
        cost_per_confirmed_inr: ratio(r.spend_inr, r.confirmed),
        cost_per_verified_attendee_inr: attendedKnown ? ratio(r.spend_inr, r.verified_attendees) : null,
        share_of_spend: shareSpend,
        share_of_registrations: shareRegs,
        share_of_attendees: shareAtt,
        efficiency_index: shareSpend && outcomeShare != null ? outcomeShare / shareSpend : null,
      } as CampaignRow;
    });
  });
}

export interface FunnelStage {
  key: string;
  label: string;
  value: number;
  unit: 'events' | 'people';
  /** conversion from the previous stage in the same unit group (fraction), null for the first stage */
  conversion: number | null;
  note?: string;
}

/** Overall funnel as of the date: anonymous event counts first, then identified external people. */
export function getFunnel(db: Db, asOf?: string | null, campaignId?: string | null): { anonymous: FunnelStage[]; people: FunnelStage[]; walkIns: number; attendedKnown: boolean } {
  return db.withAsOf(asOf, () => {
    const rows = getCampaignFunnel(db).filter((r) => !campaignId || r.campaign_id === campaignId);
    const sum = (k: keyof CampaignRow) => rows.reduce((s, r) => s + ((r[k] as number) ?? 0), 0);
    const ev = getEvent(db);
    const attendedKnown = phaseFor(db.getAsOf(), ev) !== 'pre_event';
    const walkIns = campaignId ? 0 : Number(db.scalar("SELECT COUNT(*) FROM asof_visitors WHERE visitor_type = 'walk_in'") ?? 0);
    const mk = (key: string, label: string, value: number, unit: 'events' | 'people', prev: number | null, note?: string): FunnelStage => ({
      key,
      label,
      value,
      unit,
      conversion: prev == null ? null : ratio(value, prev),
      note,
    });
    const impressions = sum('impressions');
    const clicks = sum('clicks');
    const sessions = sum('landing_sessions');
    const starts = sum('anonymous_form_starts');
    const identified = sum('identified_people');
    const idStarts = sum('identified_form_starters');
    const regs = sum('registrations');
    const confirmed = sum('confirmed');
    const attended = sum('verified_attendees');
    return {
      anonymous: [
        mk('impressions', 'Impressions', impressions, 'events', null),
        mk('clicks', 'Clicks', clicks, 'events', impressions),
        mk('sessions', 'Landing-page sessions', sessions, 'events', clicks),
        mk('form_starts', 'Form starts (anonymous)', starts, 'events', sessions),
      ],
      people: [
        mk('identified', 'Identified people', identified, 'people', null, 'distinct external people first seen via a campaign'),
        mk('id_form_starts', 'Started registration', idStarts, 'people', identified),
        mk('registered', 'Registered', regs, 'people', idStarts),
        mk('confirmed', 'Confirmed', confirmed, 'people', regs, 'latest status as of the date'),
        mk('attended', 'Attended (verified)', attended, 'people', confirmed, attendedKnown ? 'admitted + verified check-in' : 'not observable before gates open'),
      ],
      walkIns,
      attendedKnown,
    };
  });
}

export interface DailyPoint {
  date: string;
  impressions: number;
  clicks: number;
  sessions: number;
  formStarts: number;
  spend: number;
  identified: number;
  registrations: number;
  visitors: number;
  cumSpend: number;
  cumIdentified: number;
  cumRegistrations: number;
  cumVisitors: number;
  /** point-in-time status counts at end of day */
  confirmed: number;
  cancelled: number;
  waitlisted: number;
  interested: number;
}

/** Day-by-day series across the whole data window (not limited by the as-of date; callers slice). */
export function getDailySeries(db: Db, campaignId: string | null = null): DailyPoint[] {
  const ev = getEvent(db);
  const p = [campaignId];
  const mk = db.all(
    `SELECT activity_date d, SUM(impressions) impressions, SUM(clicks) clicks, SUM(landing_page_sessions) sessions,
            SUM(registration_starts) form_starts, SUM(marketing_spend_inr) spend
     FROM campaign_daily WHERE (?1 IS NULL OR campaign_id = ?1) GROUP BY 1`,
    p,
  );
  const ident = db.all(
    `SELECT substr(first_seen_at,1,10) d, COUNT(*) n FROM people
     WHERE person_type = 'external' AND (?1 IS NULL OR first_campaign_id = ?1) GROUP BY 1`,
    p,
  );
  const regs = db.all(
    `SELECT d, COUNT(*) n FROM (
       SELECT r.person_id, substr(MIN(r.registered_at),1,10) d FROM registrations r JOIN people p ON p.person_id = r.person_id
       WHERE p.person_type = 'external' AND (?1 IS NULL OR r.campaign_id = ?1) GROUP BY r.person_id) GROUP BY d`,
    p,
  );
  const status = db.all(
    `WITH h AS (
       SELECT rh.status, substr(rh.effective_at,1,10) d,
              LAG(rh.status) OVER (PARTITION BY rh.registration_id ORDER BY rh.effective_at, rh.history_id) prev
       FROM registration_history rh
       JOIN registrations r ON r.registration_id = rh.registration_id
       JOIN people p ON p.person_id = r.person_id
       WHERE p.person_type = 'external' AND (?1 IS NULL OR r.campaign_id = ?1))
     SELECT d, status, SUM(delta) n FROM (
       SELECT d, status, 1 delta FROM h UNION ALL SELECT d, prev, -1 FROM h WHERE prev IS NOT NULL) GROUP BY d, status`,
    p,
  );
  const vis = db.all(
    `SELECT d, COUNT(*) n FROM (
       SELECT k.person_id, substr(MIN(k.occurred_at),1,10) d FROM checkins k JOIN people p ON p.person_id = k.person_id
       WHERE k.result = 'admitted' AND k.verification = 'verified' AND p.person_type = 'external'
         AND (?1 IS NULL OR EXISTS (SELECT 1 FROM registrations r WHERE r.person_id = k.person_id AND r.campaign_id = ?1))
       GROUP BY k.person_id) GROUP BY d`,
    p,
  );
  const byDate = <T extends { d: string }>(rows: T[]) => new Map(rows.map((r) => [r.d, r]));
  const mkMap = byDate(mk as any[]);
  const idMap = byDate(ident as any[]);
  const regMap = byDate(regs as any[]);
  const visMap = byDate(vis as any[]);
  const stMap = new Map<string, Record<string, number>>();
  for (const s of status) {
    if (!stMap.has(s.d)) stMap.set(s.d, {});
    stMap.get(s.d)![s.status] = s.n;
  }
  const out: DailyPoint[] = [];
  let cumSpend = 0;
  let cumIdentified = 0;
  let cumRegistrations = 0;
  let cumVisitors = 0;
  const st: Record<string, number> = { confirmed: 0, cancelled: 0, waitlisted: 0, interested: 0 };
  const n = diffDays(ev.history_end, ev.history_start);
  for (let i = 0; i <= n; i++) {
    const date = addDays(ev.history_start, i);
    const m: any = mkMap.get(date) ?? {};
    const identified = (idMap.get(date) as any)?.n ?? 0;
    const registrations = (regMap.get(date) as any)?.n ?? 0;
    const visitors = (visMap.get(date) as any)?.n ?? 0;
    const deltas = stMap.get(date) ?? {};
    for (const key of Object.keys(deltas)) st[key] = (st[key] ?? 0) + deltas[key];
    cumSpend += m.spend ?? 0;
    cumIdentified += identified;
    cumRegistrations += registrations;
    cumVisitors += visitors;
    out.push({
      date,
      impressions: m.impressions ?? 0,
      clicks: m.clicks ?? 0,
      sessions: m.sessions ?? 0,
      formStarts: m.form_starts ?? 0,
      spend: m.spend ?? 0,
      identified,
      registrations,
      visitors,
      cumSpend,
      cumIdentified,
      cumRegistrations,
      cumVisitors,
      confirmed: st.confirmed ?? 0,
      cancelled: st.cancelled ?? 0,
      waitlisted: st.waitlisted ?? 0,
      interested: st.interested ?? 0,
    });
  }
  return out;
}

export interface TargetVersion {
  target_id: number;
  effective_at: string;
  target_version: string | null;
  identified_external_people_goal: number | null;
  registration_goal: number | null;
  unique_external_visitors_goal: number | null;
  marketing_budget_inr: number | null;
}
export function getTargetVersions(db: Db): TargetVersion[] {
  return db.all<TargetVersion>('SELECT * FROM targets ORDER BY effective_at, target_id');
}

export interface PeriodDriver {
  campaign_id: string;
  campaign_name: string;
  regs_current: number;
  regs_previous: number;
  sessions_current: number;
  sessions_previous: number;
  spend_current: number;
  spend_previous: number;
  delta_regs: number;
  /** change explained by more/less traffic at the previous conversion rate */
  traffic_effect: number;
  /** change explained by a different sessions -> registration conversion rate */
  conversion_effect: number;
  conv_current: number | null;
  conv_previous: number | null;
}

/** Compare the last `windowDays` ending on the as-of date with the window before it, per campaign. */
export function getPeriodDrivers(db: Db, asOf?: string | null, windowDays = 7): { current: [string, string]; previous: [string, string]; rows: PeriodDriver[]; total: Omit<PeriodDriver, 'campaign_id' | 'campaign_name'>; anchored_to_registration_close: boolean } {
  const date = asOf ?? db.getAsOf();
  // Registrations stop the day before gates open, so later snapshots compare the last two periods of the registration window.
  const lastRegDay = addDays(getEvent(db).event_start_date, -1);
  const anchored = date > lastRegDay;
  const c1 = anchored ? lastRegDay : date;
  const c0 = addDays(date, -(windowDays - 1));
  const p1 = addDays(c0, -1);
  const p0 = addDays(p1, -(windowDays - 1));
  const rows = db.all(
    `SELECT c.campaign_id, c.campaign_name,
       (SELECT COUNT(DISTINCT r.person_id) FROM registrations r JOIN people p ON p.person_id = r.person_id
         WHERE r.campaign_id = c.campaign_id AND p.person_type = 'external' AND substr(r.registered_at,1,10) BETWEEN ?1 AND ?2) regs_current,
       (SELECT COUNT(DISTINCT r.person_id) FROM registrations r JOIN people p ON p.person_id = r.person_id
         WHERE r.campaign_id = c.campaign_id AND p.person_type = 'external' AND substr(r.registered_at,1,10) BETWEEN ?3 AND ?4) regs_previous,
       (SELECT COALESCE(SUM(landing_page_sessions),0) FROM campaign_daily d WHERE d.campaign_id = c.campaign_id AND d.activity_date BETWEEN ?1 AND ?2) sessions_current,
       (SELECT COALESCE(SUM(landing_page_sessions),0) FROM campaign_daily d WHERE d.campaign_id = c.campaign_id AND d.activity_date BETWEEN ?3 AND ?4) sessions_previous,
       (SELECT COALESCE(SUM(marketing_spend_inr),0) FROM campaign_daily d WHERE d.campaign_id = c.campaign_id AND d.activity_date BETWEEN ?1 AND ?2) spend_current,
       (SELECT COALESCE(SUM(marketing_spend_inr),0) FROM campaign_daily d WHERE d.campaign_id = c.campaign_id AND d.activity_date BETWEEN ?3 AND ?4) spend_previous
     FROM campaigns c ORDER BY c.campaign_id`,
    [c0, c1, p0, p1],
  );
  const enrich = (r: any) => {
    const convCur = ratio(r.regs_current, r.sessions_current);
    const convPrev = ratio(r.regs_previous, r.sessions_previous);
    const delta = r.regs_current - r.regs_previous;
    // Standard two-factor decomposition: traffic effect at the old rate, conversion effect on the new traffic.
    const traffic = convPrev == null ? delta : (r.sessions_current - r.sessions_previous) * convPrev;
    const conversion = delta - traffic;
    return { ...r, delta_regs: delta, traffic_effect: traffic, conversion_effect: conversion, conv_current: convCur, conv_previous: convPrev };
  };
  const out = rows.map(enrich) as PeriodDriver[];
  const sum = (k: string) => rows.reduce((s, r) => s + (r[k] as number), 0);
  const total = enrich({
    regs_current: sum('regs_current'),
    regs_previous: sum('regs_previous'),
    sessions_current: sum('sessions_current'),
    sessions_previous: sum('sessions_previous'),
    spend_current: sum('spend_current'),
    spend_previous: sum('spend_previous'),
  });
  return { current: [c0, c1], previous: [p0, p1], rows: out, total, anchored_to_registration_close: anchored };
}

export interface GateStats {
  verified_admission_events: number;
  denied_events: number;
  pending_unverified_events: number;
  /** external people whose only gate records are denied scans (never admitted + verified) */
  denied_only_people: number;
  /** external people whose only gate records are pending / unverified (never admitted + verified) */
  pending_only_people: number;
  denied_then_admitted_people: number;
  non_external_admitted_people: number;
  both_days_visitors: number;
  manual_only_visitors: number;
  by_day: Array<{ day: string; verified_external_visitors: number; verified_admission_events: number }>;
  by_hour: Array<{ day: string; hour: string; admissions: number }>;
}

export function getGateStats(db: Db, asOf?: string | null): GateStats {
  return db.withAsOf(asOf, () => {
    const ev = db.get(
      `SELECT COALESCE(SUM(is_verified_admission),0) verified_admission_events,
              COALESCE(SUM(result = 'denied'),0) denied_events,
              COALESCE(SUM(CASE WHEN result = 'pending' OR verification <> 'verified' THEN 1 ELSE 0 END),0) pending_unverified_events
       FROM asof_checkins`,
    )!;
    const people = db.get(
      `WITH a AS (
         SELECT person_id, person_type, MAX(is_verified_admission) v, MAX(result = 'denied') den,
                MAX(CASE WHEN result = 'pending' OR verification <> 'verified' THEN 1 ELSE 0 END) pen
         FROM asof_checkins GROUP BY person_id)
       SELECT COALESCE(SUM(CASE WHEN person_type = 'external' AND v = 0 AND den = 1 THEN 1 ELSE 0 END),0) denied_only_people,
              COALESCE(SUM(CASE WHEN person_type = 'external' AND v = 0 AND den = 0 AND pen = 1 THEN 1 ELSE 0 END),0) pending_only_people,
              COALESCE(SUM(CASE WHEN person_type = 'external' AND v = 1 AND den = 1 THEN 1 ELSE 0 END),0) denied_then_admitted_people,
              COALESCE(SUM(CASE WHEN COALESCE(person_type,'') <> 'external' AND v = 1 THEN 1 ELSE 0 END),0) non_external_admitted_people
       FROM a`,
    )!;
    const both = Number(db.scalar('SELECT COUNT(*) FROM asof_visitors WHERE days_attended >= 2') ?? 0);
    const manualOnly = Number(
      db.scalar(
        `SELECT COUNT(*) FROM (SELECT person_id FROM asof_checkins WHERE is_verified_admission = 1 AND person_type = 'external'
           GROUP BY person_id HAVING MAX(source = 'scanner') = 0)`,
      ) ?? 0,
    );
    const byDay = db.all(
      `SELECT event_day day, COUNT(DISTINCT CASE WHEN person_type = 'external' THEN person_id END) verified_external_visitors, COUNT(*) verified_admission_events
       FROM asof_checkins WHERE is_verified_admission = 1 GROUP BY 1 ORDER BY 1`,
    ) as any[];
    const byHour = db.all(
      `SELECT event_day day, substr(occurred_at, 12, 2) hour, COUNT(*) admissions
       FROM asof_checkins WHERE is_verified_admission = 1 AND person_type = 'external' GROUP BY 1, 2 ORDER BY 1, 2`,
    ) as any[];
    return { ...(ev as any), ...(people as any), both_days_visitors: both, manual_only_visitors: manualOnly, by_day: byDay, by_hour: byHour };
  });
}

export interface EngagementSignal {
  signal: string;
  label: string;
  with_signal_registrations: number;
  with_signal_show_rate: number | null;
  without_signal_registrations: number;
  without_signal_show_rate: number | null;
  /** percentage-point difference in show rate (with - without) */
  lift_pp: number | null;
}

/** Does an upstream engagement signal predict attendance? Descriptive association only, never causal. */
export function getEngagementSignals(db: Db, asOf?: string | null): EngagementSignal[] {
  return db.withAsOf(asOf, () => {
    const defs: Array<[string, string]> = [
      ['brochure_download', 'Downloaded the programme'],
      ['event_question_submitted', 'Asked a question (mostly about group participation)'],
      ['nurture_email_opened', 'Opened a nurture email'],
      ['nurture_email_clicked', 'Clicked a nurture email'],
      ['opted_out', 'Opted out of nurture'],
    ];
    return defs.map(([signal, label]) => {
      const r = db.get(
        `WITH reg AS (SELECT DISTINCT person_id FROM asof_registrations WHERE person_type = 'external'),
              sig AS (SELECT DISTINCT person_id FROM asof_interactions WHERE event_type = ?1),
              vis AS (SELECT person_id FROM asof_visitors)
         SELECT SUM(CASE WHEN sig.person_id IS NOT NULL THEN 1 ELSE 0 END) w_n,
                SUM(CASE WHEN sig.person_id IS NOT NULL AND vis.person_id IS NOT NULL THEN 1 ELSE 0 END) w_att,
                SUM(CASE WHEN sig.person_id IS NULL THEN 1 ELSE 0 END) wo_n,
                SUM(CASE WHEN sig.person_id IS NULL AND vis.person_id IS NOT NULL THEN 1 ELSE 0 END) wo_att
         FROM reg LEFT JOIN sig ON sig.person_id = reg.person_id LEFT JOIN vis ON vis.person_id = reg.person_id`,
        [signal],
      )!;
      const w = ratio(r.w_att, r.w_n);
      const wo = ratio(r.wo_att, r.wo_n);
      return {
        signal,
        label,
        with_signal_registrations: r.w_n ?? 0,
        with_signal_show_rate: w,
        without_signal_registrations: r.wo_n ?? 0,
        without_signal_show_rate: wo,
        lift_pp: w != null && wo != null ? (w - wo) * 100 : null,
      };
    });
  });
}

export interface NurtureRow {
  campaign_id: string;
  campaign_name: string;
  emailed_people: number;
  opened_people: number;
  clicked_people: number;
  opted_out_people: number;
  emailed_then_registered: number;
  open_rate: number | null;
  click_rate: number | null;
  opt_out_rate: number | null;
}
export function getNurtureStats(db: Db, asOf?: string | null): NurtureRow[] {
  return db.withAsOf(asOf, () =>
    (
      db.all(
        `WITH e AS (
           SELECT campaign_id, person_id,
                  MAX(event_type = 'nurture_email_sent') sent, MAX(event_type = 'nurture_email_opened') opened,
                  MAX(event_type = 'nurture_email_clicked') clicked, MAX(event_type = 'opted_out') opted
           FROM asof_interactions WHERE person_type = 'external' GROUP BY campaign_id, person_id)
         SELECT c.campaign_id, c.campaign_name,
                COALESCE(SUM(e.sent),0) emailed_people, COALESCE(SUM(e.sent AND e.opened),0) opened_people,
                COALESCE(SUM(e.sent AND e.clicked),0) clicked_people, COALESCE(SUM(e.opted),0) opted_out_people,
                COALESCE(SUM(CASE WHEN e.sent = 1 AND EXISTS (SELECT 1 FROM asof_registrations r WHERE r.person_id = e.person_id) THEN 1 ELSE 0 END),0) emailed_then_registered
         FROM campaigns c LEFT JOIN e ON e.campaign_id = c.campaign_id GROUP BY c.campaign_id, c.campaign_name ORDER BY c.campaign_id`,
      ) as any[]
    ).map((r) => ({
      ...r,
      open_rate: ratio(r.opened_people, r.emailed_people),
      click_rate: ratio(r.clicked_people, r.emailed_people),
      opt_out_rate: ratio(r.opted_out_people, r.emailed_people),
    })),
  );
}

export interface BacklogStats {
  waitlisted: number;
  oldest_waitlisted_since: string | null;
  oldest_waitlist_days: number | null;
  pending_interested: number;
  /** 'interested' registrations older than `staleDays` days with no confirmation */
  stale_interested: number;
  stale_days: number;
  form_abandoners: number;
}
export function getBacklog(db: Db, asOf?: string | null, staleDays = 5): BacklogStats {
  return db.withAsOf(asOf, () => {
    const date = db.getAsOf();
    const w = db.get("SELECT COUNT(*) n, MIN(status_since) oldest FROM asof_registrations WHERE person_type = 'external' AND status = 'waitlisted'")!;
    const pend = Number(db.scalar("SELECT COUNT(*) FROM asof_registrations WHERE person_type = 'external' AND status = 'interested'") ?? 0);
    const stale = Number(
      db.scalar("SELECT COUNT(*) FROM asof_registrations WHERE person_type = 'external' AND status = 'interested' AND substr(registered_at,1,10) <= ?", [addDays(date, -staleDays)]) ?? 0,
    );
    const abandon = Number(
      db.scalar(
        `SELECT COUNT(DISTINCT i.person_id) FROM asof_interactions i
         WHERE i.event_type = 'registration_start' AND i.person_type = 'external'
           AND NOT EXISTS (SELECT 1 FROM asof_registrations r WHERE r.person_id = i.person_id)`,
      ) ?? 0,
    );
    return {
      waitlisted: w.n ?? 0,
      oldest_waitlisted_since: w.oldest ?? null,
      oldest_waitlist_days: w.oldest ? diffDays(date, String(w.oldest).slice(0, 10)) : null,
      pending_interested: pend,
      stale_interested: stale,
      stale_days: staleDays,
      form_abandoners: abandon,
    };
  });
}

export interface DataQuality {
  source_file: string | null;
  imported_at: string | null;
  tables: Array<{ table_name: string; rows_read: number; rows_kept: number; exact_duplicates: number; conflicting_duplicates: number; rows_skipped: number }>;
  duplicates: Array<{ table_name: string; record_id: string; copies: number; conflict: number }>;
  people_by_type: Array<{ person_type: string; first_touch_source: string; people: number }>;
  orphan_registrations: number;
  orphan_checkins: number;
  negative_spend_rows: Array<{ activity_id: string; campaign_id: string; activity_date: string; marketing_spend_inr: number; platform: string }>;
  shared_names: number;
  manual_edits: number;
}
export function getDataQuality(db: Db): DataQuality {
  const tables = db.all('SELECT table_name, rows_read, rows_kept, exact_duplicates, conflicting_duplicates, rows_skipped FROM import_log ORDER BY id') as any[];
  const meta = db.get('SELECT source_file, imported_at FROM import_log ORDER BY id LIMIT 1');
  return {
    source_file: meta?.source_file ?? null,
    imported_at: meta?.imported_at ?? null,
    tables,
    duplicates: db.all('SELECT table_name, record_id, copies, conflict FROM dq_duplicates ORDER BY table_name, record_id') as any[],
    people_by_type: db.all('SELECT person_type, first_touch_source, COUNT(*) people FROM people GROUP BY 1, 2 ORDER BY 1, 2') as any[],
    orphan_registrations: Number(db.scalar('SELECT COUNT(*) FROM registrations r WHERE NOT EXISTS (SELECT 1 FROM people p WHERE p.person_id = r.person_id)') ?? 0),
    orphan_checkins: Number(db.scalar('SELECT COUNT(*) FROM checkins k WHERE NOT EXISTS (SELECT 1 FROM people p WHERE p.person_id = k.person_id)') ?? 0),
    negative_spend_rows: db.all('SELECT activity_id, campaign_id, activity_date, marketing_spend_inr, platform FROM campaign_daily WHERE marketing_spend_inr < 0 ORDER BY activity_date') as any[],
    shared_names: Number(db.scalar('SELECT COUNT(*) FROM (SELECT person_name FROM people GROUP BY 1 HAVING COUNT(*) > 1)') ?? 0),
    manual_edits: Number(db.scalar("SELECT COUNT(*) FROM change_log WHERE entity IN ('campaign_daily','targets','campaigns','source_row')") ?? 0),
  };
}
