/**
 * Tool execution against the live workspace database (runs in the browser).
 * Every result is computed at call time, so edits made in the tool are reflected in the next answer.
 */
import type { Db } from '../data/db';
import { getBacklog, getCampaignFunnel, getDataQuality, getEngagementSignals, getEvent, getGateStats, getKpis, getPeriodDrivers, type CampaignRow } from '../data/metrics';
import { getGapBridge, getInsights, getPortfolio, getProjection, getRecommendations, simulateReallocation } from '../data/insights';
import { CAMPAIGN_STATUSES, TASK_PRIORITIES, TASK_STATUSES, createTask, listChangeLog, listTasks, listTeam, logDecision, updateCampaign, updateTask } from '../data/mutations';
import { BETS, CITY, NEXT_EDITION, REJECTED_IDEAS, betContributions, betScore, computePlan, defaultScenario, getScenario, measure } from '../data/plan';
import { datasetStateOf } from './context';
import { todayIso } from '../data/format';
import type { ToolCall, ToolResult } from './types';

export type ActionType = 'create_task' | 'update_task' | 'set_campaign_status' | 'log_decision';
export interface ProposedAction {
  id: string;
  type: ActionType;
  /** validated, normalised fields ready to apply */
  payload: Record<string, any>;
  /** one-line human summary */
  summary: string;
  status: 'pending' | 'approved' | 'dismissed' | 'failed';
  /** what happened on approval, e.g. "Created task #14" */
  result?: string;
  taskId?: number;
}

export interface ToolContext {
  db: Db;
  /** called when the model proposes actions; the UI renders confirmation cards */
  onProposal: (actions: ProposedAction[]) => void;
}

const r2 = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 100) / 100);
const pct = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? null : Math.round(n * 10000) / 100);
const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

class ToolInputError extends Error {}

function resolveAsOf(db: Db, value: unknown): string {
  const ev = getEvent(db);
  if (value == null || value === '') return db.getAsOf();
  if (!isDate(value)) throw new ToolInputError(`as_of_date must be YYYY-MM-DD, got "${String(value)}".`);
  if (value < ev.history_start || value > ev.history_end)
    throw new ToolInputError(`as_of_date ${value} is outside the covered history window ${ev.history_start} to ${ev.history_end}. The workspace has no records for that date, so this cannot be answered from the data.`);
  return value;
}

function campaignForLlm(r: CampaignRow) {
  return {
    campaign_id: r.campaign_id,
    campaign_name: r.campaign_name,
    channel: r.channel,
    owner_id: r.owner_id,
    owner_name: r.owner_name,
    status: r.status,
    spend_inr: r.spend_inr,
    anonymous_events: { impressions: r.impressions, clicks: r.clicks, landing_sessions: r.landing_sessions, form_starts: r.anonymous_form_starts },
    people: {
      identified: r.identified_people,
      started_form: r.identified_form_starters,
      registered: r.registrations,
      confirmed: r.confirmed,
      cancelled: r.cancelled,
      waitlisted: r.waitlisted,
      pending_interested: r.pending_interested,
      verified_attendees: r.show_rate == null ? null : r.verified_attendees,
    },
    rates_pct: {
      ctr: pct(r.ctr),
      click_to_session: pct(r.click_to_session),
      session_to_identified: pct(r.session_to_identified),
      identified_to_registered: pct(r.identified_to_registered),
      registered_to_confirmed: pct(r.registered_to_confirmed),
      confirmed_to_attended: pct(r.confirmed_to_attended),
      show_rate_registered_to_attended: pct(r.show_rate),
      cancel_rate: pct(r.cancel_rate),
      programme_download_rate: pct(r.programme_download_rate),
    },
    cost_inr: {
      per_registration: r2(r.cost_per_registration_inr),
      per_confirmed: r2(r.cost_per_confirmed_inr),
      per_verified_attendee: r2(r.cost_per_verified_attendee_inr),
    },
    share_pct: { of_spend: pct(r.share_of_spend), of_registrations: pct(r.share_of_registrations), of_verified_attendees: pct(r.share_of_attendees) },
    efficiency_index: r2(r.efficiency_index),
  };
}

type Handler = (ctx: ToolContext, input: Record<string, any>) => unknown;

const handlers: Record<string, Handler> = {
  get_kpi_snapshot: ({ db }, input) => {
    const asOf = resolveAsOf(db, input.as_of_date);
    const k = getKpis(db, asOf);
    const p = getProjection(db, asOf);
    const ev = getEvent(db);
    const attended = k.phase !== 'pre_event';
    return {
      as_of_date: asOf,
      phase: k.phase,
      note: attended ? undefined : 'Gates have not opened at this date: attendance, show rate and cost per visitor are NOT observable yet (null).',
      event: { name: ev.event_name, gates_open: ev.event_starts_at, gates_close: ev.event_ends_at, days_to_event: k.days_to_event },
      target_version_in_force: k.target_version,
      identified_external_people: { value: k.identified_external_people, via_campaigns: k.identified_via_campaigns, goal: k.identified_external_people_goal, attainment_pct: pct(k.identified_goal_attainment) },
      external_registrations: {
        value: k.external_registrations,
        goal: k.registration_goal,
        attainment_pct: pct(k.registration_goal_attainment),
        by_current_status: { confirmed: k.confirmed_registrations, pending_interested: k.pending_interested_registrations, waitlisted: k.waitlisted_registrations, cancelled: k.cancelled_registrations },
      },
      verified_external_visitors: attended
        ? { value: k.verified_external_visitors, registered_attendees: k.registered_visitors, walk_ins: k.walk_in_visitors, goal: k.unique_external_visitors_goal, attainment_pct: pct(k.visitor_goal_attainment) }
        : { value: null, goal: k.unique_external_visitors_goal },
      marketing: {
        spend_inr: k.marketing_spend_inr,
        budget_inr: k.marketing_budget_inr,
        budget_used_pct: pct(k.budget_utilisation),
        budget_remaining_inr: k.budget_remaining_inr,
        cost_per_registration_inr: r2(k.cost_per_registration_inr),
        cost_per_confirmed_inr: r2(k.cost_per_confirmed_inr),
        blended_cost_per_verified_visitor_inr: r2(k.blended_cost_per_visitor_inr),
      },
      show_rate_pct: { registered_to_attended: pct(k.show_rate), confirmed_to_attended: pct(k.confirmed_show_rate), plan_implied_assumption: pct(k.plan_implied_show_rate) },
      campaign_time_elapsed_pct: pct(k.time_elapsed),
      projection: {
        basis: k.phase === 'pre_event' ? 'run-rate ESTIMATE using only records up to the as-of date' : 'actuals (event has started or finished)',
        registration_days_left: p.days_left_to_register,
        registrations_per_day: { trailing_7d: r2(p.reg_rate_7d), trailing_14d: r2(p.reg_rate_14d), trailing_28d: r2(p.reg_rate_28d), needed_to_hit_goal: r2(p.required_daily_registrations) },
        projected_registrations: p.projected_registrations,
        projected_verified_visitors: p.projected_visitors,
        show_rate_used_pct: pct(p.show_rate_used),
        show_rate_basis: p.show_rate_basis,
        projected_spend_inr: p.projected_spend_inr,
        method: p.method,
      },
    };
  },

  get_campaign_performance: ({ db }, input) => {
    const asOf = resolveAsOf(db, input.as_of_date);
    const rows = getCampaignFunnel(db, asOf);
    const k = getKpis(db, asOf);
    const attended = k.phase !== 'pre_event';
    const pf = getPortfolio(rows, attended);
    const id = input.campaign_id ? String(input.campaign_id).toUpperCase() : null;
    if (id && !rows.some((r) => r.campaign_id === id)) throw new ToolInputError(`Unknown campaign_id "${input.campaign_id}". Known ids: ${rows.map((r) => `${r.campaign_id} (${r.campaign_name})`).join(', ')}.`);
    return {
      as_of_date: asOf,
      phase: k.phase,
      note: attended
        ? `Campaign rows cover people whose registration names that campaign. ${k.walk_in_visitors} walk-ins have no campaign, so campaign attendees sum to ${pf.attendees}, not ${k.verified_external_visitors}.`
        : 'Gates have not opened: verified_attendees, show rate and cost per attendee are null. Judge quality on confirm rate, cancel rate and programme_download_rate.',
      attribution: 'registrations.campaign_id = recorded acquisition source (equals first touch in this dataset). Association, not proven incremental attendance.',
      campaigns: rows.filter((r) => !id || r.campaign_id === id).map(campaignForLlm),
      portfolio: {
        spend_inr: pf.spend,
        landing_sessions: pf.sessions,
        identified: pf.identified,
        registered: pf.registrations,
        confirmed: pf.confirmed,
        cancelled: pf.cancelled,
        verified_attendees_attributed: attended ? pf.attendees : null,
        rates_pct: {
          session_to_identified: pct(pf.session_to_identified),
          identified_to_registered: pct(pf.identified_to_registered),
          registered_to_confirmed: pct(pf.registered_to_confirmed),
          confirmed_to_attended: pct(pf.confirmed_to_attended),
          show_rate_registered_to_attended: pct(pf.show_rate),
          cancel_rate: pct(pf.cancel_rate),
          programme_download_rate: pct(pf.programme_download_rate),
        },
        cost_inr: { per_registration: r2(pf.cost_per_registration), per_confirmed: r2(pf.cost_per_confirmed), per_verified_attendee: r2(pf.cost_per_attendee) },
      },
    };
  },

  get_recommendations: ({ db }, input) => {
    const asOf = resolveAsOf(db, input.as_of_date);
    const rec = getRecommendations(db, asOf);
    return {
      as_of_date: asOf,
      phase: rec.phase,
      outcome_unit: rec.outcome_unit,
      thresholds: rec.thresholds,
      verdicts: rec.items.map((r) => ({
        campaign_id: r.campaign_id,
        campaign_name: r.campaign_name,
        owner_id: r.owner_id,
        verdict: r.verdict,
        confidence: r.confidence,
        rule_fired: r.rule,
        efficiency_index: r2(r.efficiency_index),
        quality_flag: r.quality_flag,
        reasons: r.reasons,
        bottleneck: r.bottleneck ? { stage: r.bottleneck.label, own_pct: pct(r.bottleneck.own), portfolio_pct: pct(r.bottleneck.benchmark), upside: Math.round(r.bottleneck.upside), unit: r.bottleneck.upside_unit } : null,
        suggested_actions: r.actions,
      })),
      caveat: 'Rule-based verdicts from editable thresholds. Efficiency uses average cost to date, not marginal cost.',
    };
  },

  get_findings: ({ db }, input) => {
    const asOf = resolveAsOf(db, input.as_of_date);
    const gap = getGapBridge(db, asOf);
    const gate = getGateStats(db, asOf);
    const backlog = getBacklog(db, asOf);
    return {
      as_of_date: asOf,
      findings: getInsights(db, asOf).map((i) => ({ id: i.id, severity: i.severity, category: i.category, basis: i.basis, campaign_id: i.campaign_id ?? null, title: i.title, detail: i.detail, evidence: i.evidence, suggested_task: i.task ? { title: i.task.title, priority: i.task.priority, expected_impact: i.task.expected_impact ?? null, owner_id: i.task.owner_id ?? null } : null })),
      gap_bridge: {
        visitor_goal: gap.goal,
        verified_visitors: gap.phase === 'pre_event' ? null : gap.actual,
        gap_to_goal: gap.phase === 'pre_event' ? null : gap.gap,
        recoverable_items: gap.items.map((it) => ({ item: it.label, people: it.people, estimated_attendees: Math.round(it.est_attendees), basis: it.basis })),
        note: 'estimated_attendees are ESTIMATES. Operational leaks (unconfirmed registrations, gate failures) are separate from the low-show campaign item; do not add all items into one total without saying they rest on different assumptions.',
      },
      engagement_signals_vs_attendance: gap.phase === 'pre_event'
        ? null
        : {
            population: 'external people WITH a registration (the fair comparison: nurture emails went only to people who had not registered yet)',
            signals: getEngagementSignals(db, asOf).map((s) => ({ signal: s.signal, label: s.label, registrants_with_signal: s.with_signal_registrations, show_rate_with_pct: pct(s.with_signal_show_rate), show_rate_without_pct: pct(s.without_signal_show_rate), difference_pp: r2(s.lift_pp) })),
            caveat: 'Association only. No hold-out group exists, so no signal can be shown to cause attendance.',
          },
      backlog: { waitlisted: backlog.waitlisted, oldest_waitlisted_since: backlog.oldest_waitlisted_since, pending_interested: backlog.pending_interested, stale_interested: backlog.stale_interested, stale_after_days: backlog.stale_days, identified_form_abandoners: backlog.form_abandoners },
      gate:
        gap.phase === 'pre_event'
          ? null
          : {
              verified_admission_events: gate.verified_admission_events,
              denied_events: gate.denied_events,
              pending_or_unverified_events: gate.pending_unverified_events,
              people_denied_and_never_admitted: gate.denied_only_people,
              people_with_only_pending_scans: gate.pending_only_people,
              people_denied_then_admitted: gate.denied_then_admitted_people,
              non_external_people_admitted_excluded: gate.non_external_admitted_people,
              visitors_attending_both_days: gate.both_days_visitors,
              verified_external_visitors_by_day: gate.by_day,
              busiest_hours: [...gate.by_hour].sort((a, b) => b.admissions - a.admissions).slice(0, 5),
            },
    };
  },

  compare_periods: ({ db }, input) => {
    const end = input.end_date == null || input.end_date === '' ? db.getAsOf() : resolveAsOf(db, input.end_date);
    const win = Math.max(1, Math.min(60, Math.round(Number(input.window_days) || 7)));
    const d = getPeriodDrivers(db, end, win);
    const shape = (r: any) => ({
      registrations: { current: r.regs_current, previous: r.regs_previous, change: r.delta_regs },
      explained_by: { traffic_effect: r2(r.traffic_effect), conversion_effect: r2(r.conversion_effect) },
      landing_sessions: { current: r.sessions_current, previous: r.sessions_previous },
      session_to_registration_pct: { current: pct(r.conv_current), previous: pct(r.conv_previous) },
      spend_inr: { current: r.spend_current, previous: r.spend_previous },
    });
    return {
      current_period: d.current,
      previous_period: d.previous,
      note: d.anchored_to_registration_close ? 'Registration closed the day before gates opened, so the periods are anchored on the last registration day rather than on the requested end date.' : undefined,
      method: 'change = traffic effect ((sessions now - sessions before) x previous session-to-registration rate) + conversion effect (the remainder). An accounting split, not a causal estimate.',
      total: shape(d.total),
      by_campaign: d.rows.map((r) => ({ campaign_id: r.campaign_id, campaign_name: r.campaign_name, ...shape(r) })),
    };
  },

  run_sql: ({ db }, input) => {
    if (typeof input.query !== 'string' || !input.query.trim()) throw new ToolInputError('query is required.');
    const asOf = resolveAsOf(db, input.as_of_date);
    const res = db.queryReadOnly(input.query, { asOf, maxRows: 100 });
    const rows = res.rows.map((row) => row.map((v) => (typeof v === 'string' && v.length > 240 ? `${v.slice(0, 240)}…` : typeof v === 'number' && !Number.isInteger(v) ? Math.round(v * 1e6) / 1e6 : v)));
    return {
      as_of_date_used_by_asof_views: asOf,
      columns: res.columns,
      rows,
      row_count: res.totalRows,
      truncated: res.truncated,
      note: res.truncated ? `Only the first ${rows.length} of ${res.totalRows} rows are shown. Aggregate in SQL instead of reading raw rows.` : res.totalRows === 0 ? 'The query returned no rows.' : undefined,
    };
  },

  simulate_budget_shift: ({ db }, input) => {
    const asOf = resolveAsOf(db, input.as_of_date);
    const amount = Number(input.amount_inr);
    if (!Number.isFinite(amount) || amount <= 0) throw new ToolInputError('amount_inr must be a positive number.');
    const factor = input.diminishing_returns_factor == null ? 0.7 : Math.max(0, Math.min(1, Number(input.diminishing_returns_factor)));
    const s = simulateReallocation(db, { from: String(input.from_campaign_id).toUpperCase(), to: String(input.to_campaign_id).toUpperCase(), amount, asOf, diminishingFactor: factor });
    return {
      basis: 'ESTIMATE, not a measured effect',
      as_of_date: s.as_of_date,
      outcome_unit: s.outcome_unit,
      amount_inr: s.amount_inr,
      from: { ...s.from, cost_per_outcome: r2(s.from.cost_per_outcome), outcome_lost: r2(s.from.outcome_lost) },
      to: { ...s.to, cost_per_outcome: r2(s.to.cost_per_outcome), outcome_gained_linear: r2(s.to.outcome_gained_linear), outcome_gained_conservative: r2(s.to.outcome_gained_conservative) },
      net_outcome: { linear: r2(s.net_linear), conservative: r2(s.net_conservative) },
      diminishing_returns_factor: s.diminishing_returns_factor,
      assumptions: s.assumptions,
    };
  },

  get_plan: ({ db }, input) => {
    const kind = input.scenario === 'stretch' || input.scenario === 'custom' ? input.scenario : 'base';
    const m = measure(db);
    const scenario = getScenario(db, kind);
    if (input.budget_cap_inr != null) {
      const cap = Number(input.budget_cap_inr);
      if (!Number.isFinite(cap) || cap <= 0) throw new ToolInputError('budget_cap_inr must be a positive number.');
      scenario.budgetCapInr = cap;
    }
    const res = computePlan(scenario, m);
    const out: Record<string, unknown> = {
      what_this_is: `Growth model for ${NEXT_EDITION.name} (${NEXT_EDITION.startDate} to ${NEXT_EDITION.endDate}). Driver volumes, k, leak recovery and reach are ASSUMPTIONS set by the team. Show rates, cost per registration, leak sizes and the walk-in rate are MEASURED from the workspace data as of ${m.as_of_date}.`,
      scenario: res.scenario.label,
      budget_cap_applied_inr: res.scenario.budgetCapInr,
      city: { name: CITY.name, colleges_aishe_2023_24: CITY.colleges, estimated_students: CITY.estimatedStudents, estimate_method: `${CITY.colleges} colleges x ${CITY.avgEnrolmentPerCollegeKarnataka} average enrolment per Karnataka college` },
      totals: {
        registrations: res.registrations,
        show_rate_at_channel_mix_pct: pct(res.show_rate_channel_mix),
        leak_recovery_pp: r2(res.leak_recovery_pp),
        reminder_lift_pp: res.reminder_lift_pp,
        show_rate_final_pct: pct(res.show_rate_final),
        registered_attendees: Math.round(res.registered_attendees),
        walk_ins: Math.round(res.walk_ins),
        verified_attendees: Math.round(res.attendees),
        multiple_of_measured_baseline: r2(res.multiple_of_2025),
        total_cost_inr: Math.round(res.total_cost),
        cost_per_attendee_inr: r2(res.cost_per_attendee),
        share_of_estimated_city_students_pct: pct(res.share_of_city_students),
      },
      channels: res.rows.map((r) => ({
        channel: r.name,
        driver: r.driver,
        registrations: r.registrations,
        show_rate_pct: pct(r.show_rate),
        show_rate_source: r.show_rate_source,
        attendees_at_channel_rate: Math.round(r.attendees_at_channel_rate),
        cost_per_registration_inr: r2(r.cost_per_registration),
        cost_inr: Math.round(r.cost),
        cost_per_attendee_inr: r2(r.cost_per_attendee),
        registrations_cut_by_budget_cap: r.cut_by_budget,
        measured_baseline: { registrations: r.measured_2025_registrations, verified_attendees: r.measured_2025_attendees },
      })),
      measured_baseline: {
        verified_visitors: m.total_visitors,
        registrations: m.total_registrations,
        show_rate_pct: pct(m.show_rate),
        spend_inr: m.total_spend,
        blended_cost_per_visitor_inr: r2(m.blended_cost_per_visitor),
        walk_in_rate_pct: pct(m.walk_in_rate),
        referral_k: r2(m.referral_k),
        unconfirmed_leak_pp: r2(m.unconfirmed_leak_pp),
        gate_leak_pp: r2(m.gate_leak_pp),
      },
      capacity: {
        day1_visitors: Math.round(res.capacity.day1_visitors),
        footfall_day_visits: Math.round(res.capacity.footfall_day_visits),
        peak_hour_gate_admissions: Math.round(res.capacity.peak_hour_admissions),
        scan_lanes_needed: res.capacity.lanes_needed,
        peak_people_on_site: Math.round(res.capacity.peak_concurrent),
        venue_capacity_assumption: res.capacity.venue_capacity,
        fits: res.capacity.venue_ok,
      },
      notes: res.notes,
    };
    if (res.scenario.budgetCapInr != null) {
      // Give the comparison directly: weaker models otherwise mistake the capped total for the base case.
      const uncapped = computePlan(getScenario(db, kind), m);
      out.capped_vs_uncapped = {
        uncapped_verified_attendees: Math.round(uncapped.attendees),
        capped_verified_attendees: Math.round(res.attendees),
        attendees_lost: Math.round(uncapped.attendees - res.attendees),
        uncapped_total_cost_inr: Math.round(uncapped.total_cost),
        capped_total_cost_inr: Math.round(res.total_cost),
        registrations_cut_by_channel: res.rows.filter((r) => r.cut_by_budget > 0).map((r) => ({ channel: r.name, registrations_cut: r.cut_by_budget })),
        note: `"totals" above are the CAPPED plan. The uncapped ${res.scenario.label.toLowerCase()} case is ${Math.round(uncapped.attendees)} verified attendees.`,
      };
    }
    if (input.include_bets !== false) {
      const base = computePlan(defaultScenario('base'), m);
      const stretch = computePlan(defaultScenario('stretch'), m);
      const contrib = betContributions(base, stretch, m);
      const rows = db.all('SELECT * FROM bets ORDER BY sort_order');
      out.bets = rows.map((b: any) => {
        const c = contrib.find((x) => x.bet_id === b.bet_id);
        return {
          bet_id: b.bet_id,
          name: b.name,
          stance: b.stance,
          status: b.status,
          owner_id: b.owner_id,
          thesis: b.thesis,
          incremental_verified_attendees: { base: Math.round(c?.base ?? b.incremental_attendees ?? 0), stretch: Math.round(c?.stretch ?? b.incremental_attendees ?? 0) },
          budget_inr: b.budget_inr,
          person_weeks: b.person_weeks,
          confidence: b.confidence,
          priority_score: Math.round(betScore(c?.base ?? b.incremental_attendees ?? 0, b.confidence, b.budget_inr, b.person_weeks)),
          critical_variable: b.critical_variable,
          biggest_risk: b.biggest_risk,
          early_signal: b.early_signal,
          thresholds: { scale: b.scale_rule, change: b.change_rule, stop: b.stop_rule },
          test_design: b.test_design,
          kpis: b.kpis,
          linked_campaign_ids: b.linked_campaign_ids,
        };
      });
      out.rejected_ideas = REJECTED_IDEAS;
      out.default_bet_count = BETS.length;
    }
    return out;
  },

  list_tasks: ({ db }, input) => {
    const today = todayIso();
    const tasks = listTasks(db, { status: input.status ?? null, owner_id: input.owner_id ?? null, campaign_id: input.campaign_id ? String(input.campaign_id).toUpperCase() : null, overdueOn: input.overdue_only ? today : null });
    const all = listTasks(db);
    return {
      today,
      counts: { total: all.length, open: all.filter((t) => t.status !== 'done').length, overdue: all.filter((t) => t.status !== 'done' && t.due_date && t.due_date < today).length, done: all.filter((t) => t.status === 'done').length },
      team: listTeam(db).map((m) => ({ owner_id: m.owner_id, owner_name: m.owner_name, role: m.role, open_tasks: all.filter((t) => t.owner_id === m.owner_id && t.status !== 'done').length })),
      tasks: tasks.map((t) => ({
        task_id: t.task_id,
        title: t.title,
        status: t.status,
        priority: t.priority,
        owner_id: t.owner_id,
        owner_name: t.owner_name ?? null,
        due_date: t.due_date,
        overdue: t.status !== 'done' && !!t.due_date && t.due_date < today,
        campaign_id: t.campaign_id,
        bet_id: t.bet_id,
        origin: t.source,
        evidence: t.evidence,
        expected_impact: t.expected_impact,
      })),
      note: 'Task dates are real-world dates for the next edition; they are independent of the dashboard as-of date.',
    };
  },

  get_data_quality: ({ db }) => {
    const dq = getDataQuality(db);
    const ev = getEvent(db);
    const ds = datasetStateOf(db);
    return {
      dataset: { kind: ds.kind, file: ds.file, loaded_at: ds.loaded_at, covered_history: `${ev.history_start} to ${ev.history_end}`, synthetic: ev.fictional === 1 },
      manual_edits_to_source_records: dq.manual_edits,
      recent_changes: listChangeLog(db, 12).map((c) => ({ at: c.at, by: c.actor, what: `${c.action} ${c.entity}`, record: c.entity_id, detail: c.detail.slice(0, 200) })),
      import_report: dq.tables,
      duplicate_ids_dropped: dq.duplicates.map((d) => ({ table: d.table_name, id: d.record_id, copies: d.copies, conflicting_content: d.conflict === 1 })),
      people_by_type: dq.people_by_type,
      vendor_credit_rows: dq.negative_spend_rows,
      orphans: { registrations_without_person: dq.orphan_registrations, checkins_without_person: dq.orphan_checkins },
      names_shared_by_more_than_one_person: dq.shared_names,
      rules: [
        'Exact repeated stable IDs are import copies and count once.',
        'Goals apply to distinct external people; staff, internal and test identities are excluded.',
        'Attendance requires an admitted AND verified check-in; denied and pending scans do not count.',
        'Snapshots use records up to the end of the selected day (Asia/Kolkata) and the latest status version effective by then.',
      ],
    };
  },

  propose_actions: (ctx, input) => {
    const { db } = ctx;
    if (!Array.isArray(input.actions) || input.actions.length === 0) throw new ToolInputError('actions must be a non-empty array.');
    if (input.actions.length > 6) throw new ToolInputError('Propose at most six actions at a time.');
    const team = listTeam(db);
    const campaigns = db.all<{ campaign_id: string; campaign_name: string; owner_id: string | null }>('SELECT campaign_id, campaign_name, owner_id FROM campaigns');
    const bets = db.all<{ bet_id: string }>('SELECT bet_id FROM bets').map((b) => b.bet_id);
    const today = todayIso();
    const errors: string[] = [];
    const proposals: ProposedAction[] = [];
    const ownerName = (id: string | null | undefined) => team.find((t) => t.owner_id === id)?.owner_name ?? null;
    const campaignName = (id: string | null | undefined) => campaigns.find((c) => c.campaign_id === id)?.campaign_name ?? null;

    input.actions.forEach((a: any, i: number) => {
      const n = i + 1;
      const fail = (msg: string) => errors.push(`Action ${n}: ${msg}`);
      const campaignId = a.campaign_id ? String(a.campaign_id).toUpperCase() : null;
      if (campaignId && !campaignName(campaignId)) return fail(`unknown campaign_id "${a.campaign_id}". Known: ${campaigns.map((c) => c.campaign_id).join(', ')}.`);
      const id = `act-${Date.now().toString(36)}-${i}-${Math.random().toString(36).slice(2, 6)}`;
      if (a.type === 'create_task') {
        if (!a.title || String(a.title).trim().length < 6) return fail('create_task needs a specific title.');
        if (!a.evidence || String(a.evidence).trim().length < 8) return fail('create_task needs evidence that quotes the numbers behind it.');
        let ownerId: string | null = a.owner_id ? String(a.owner_id).toUpperCase() : null;
        if (ownerId && !ownerName(ownerId)) return fail(`unknown owner_id "${a.owner_id}". Team: ${team.map((t) => `${t.owner_id} ${t.owner_name}`).join(', ')}.`);
        if (!ownerId && campaignId) ownerId = campaigns.find((c) => c.campaign_id === campaignId)?.owner_id ?? null;
        if (a.due_date && !isDate(a.due_date)) return fail('due_date must be YYYY-MM-DD.');
        if (a.due_date && a.due_date < today) return fail(`due_date ${a.due_date} is in the past; today is ${today}.`);
        if (a.priority && !TASK_PRIORITIES.includes(a.priority)) return fail(`priority must be one of ${TASK_PRIORITIES.join(', ')}.`);
        if (a.bet_id && !bets.includes(String(a.bet_id).toUpperCase())) return fail(`unknown bet_id "${a.bet_id}". Known: ${bets.join(', ')}.`);
        const payload = {
          title: String(a.title).trim().slice(0, 160),
          description: a.description ? String(a.description) : null,
          owner_id: ownerId,
          due_date: a.due_date ?? null,
          priority: a.priority ?? 'medium',
          campaign_id: campaignId,
          bet_id: a.bet_id ? String(a.bet_id).toUpperCase() : null,
          evidence: String(a.evidence),
          expected_impact: a.expected_impact ? String(a.expected_impact) : null,
        };
        proposals.push({ id, type: 'create_task', payload, status: 'pending', summary: `Create task: ${payload.title}${ownerName(ownerId) ? ` · ${ownerName(ownerId)}` : ' · unassigned'}${payload.due_date ? ` · due ${payload.due_date}` : ''}` });
      } else if (a.type === 'update_task') {
        const taskId = Number(a.task_id);
        const task = db.get<{ task_id: number; title: string }>('SELECT task_id, title FROM tasks WHERE task_id = ?', [taskId]);
        if (!task) return fail(`task_id ${a.task_id} does not exist.`);
        const patch: Record<string, any> = {};
        if (a.status) {
          if (!TASK_STATUSES.includes(a.status)) return fail(`status must be one of ${TASK_STATUSES.join(', ')}.`);
          patch.status = a.status;
        }
        if (a.owner_id) {
          const o = String(a.owner_id).toUpperCase();
          if (!ownerName(o)) return fail(`unknown owner_id "${a.owner_id}".`);
          patch.owner_id = o;
        }
        if (a.due_date) {
          if (!isDate(a.due_date)) return fail('due_date must be YYYY-MM-DD.');
          patch.due_date = a.due_date;
        }
        if (a.priority) {
          if (!TASK_PRIORITIES.includes(a.priority)) return fail(`priority must be one of ${TASK_PRIORITIES.join(', ')}.`);
          patch.priority = a.priority;
        }
        if (!Object.keys(patch).length) return fail('update_task needs at least one of status, owner_id, due_date, priority.');
        proposals.push({ id, type: 'update_task', payload: { task_id: taskId, patch, title: task.title }, status: 'pending', summary: `Update task #${taskId} "${task.title}": ${Object.entries(patch).map(([k, v]) => `${k} → ${k === 'owner_id' ? ownerName(v) : v}`).join(', ')}` });
      } else if (a.type === 'set_campaign_status') {
        if (!campaignId) return fail('set_campaign_status needs campaign_id.');
        if (!a.status || !CAMPAIGN_STATUSES.includes(a.status)) return fail(`status must be one of ${CAMPAIGN_STATUSES.join(', ')}.`);
        proposals.push({ id, type: 'set_campaign_status', payload: { campaign_id: campaignId, status: a.status, rationale: a.rationale ? String(a.rationale) : null }, status: 'pending', summary: `Set ${campaignName(campaignId)} (${campaignId}) to "${a.status}"${a.rationale ? `: ${a.rationale}` : ''}` });
      } else if (a.type === 'log_decision') {
        if (!campaignId) return fail('log_decision needs campaign_id.');
        if (!['scale', 'change', 'hold', 'stop'].includes(a.decision)) return fail('decision must be scale, change, hold or stop.');
        if (!a.evidence) return fail('log_decision needs evidence.');
        proposals.push({ id, type: 'log_decision', payload: { campaign_id: campaignId, action: a.decision, rationale: a.rationale ? String(a.rationale) : null, evidence: String(a.evidence) }, status: 'pending', summary: `Log decision: ${a.decision} ${campaignName(campaignId)} (${campaignId})` });
      } else fail(`unknown action type "${a.type}".`);
    });

    if (errors.length && proposals.length === 0) throw new ToolInputError(`No action could be proposed. ${errors.join(' ')}`);
    ctx.onProposal(proposals);
    return {
      status: 'awaiting_user_confirmation',
      proposed: proposals.map((p, i) => ({ number: i + 1, type: p.type, summary: p.summary })),
      rejected_as_invalid: errors,
      instruction: 'Nothing has been saved. The user now sees a confirmation card for each proposed action and will approve, edit or dismiss it. Tell them briefly what you proposed and why, and that it is waiting for their confirmation. Do not say anything was created.',
    };
  },
};

export function executeTool(ctx: ToolContext, call: ToolCall): ToolResult {
  const handler = handlers[call.name];
  if (!handler) return { id: call.id, name: call.name, isError: true, content: { error: `Unknown tool "${call.name}".` } };
  try {
    return { id: call.id, name: call.name, content: handler(ctx, call.input ?? {}) };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { id: call.id, name: call.name, isError: true, content: { error: message, hint: e instanceof ToolInputError ? undefined : call.name === 'run_sql' ? 'Fix the SQL (SQLite dialect; only the documented tables and views exist) and try again.' : undefined } };
  }
}

/** Apply an approved proposal. Runs inside the workspace mutate() so analytics refresh and the change is persisted and logged. */
export function applyAction(db: Db, action: ProposedAction): { result: string; taskId?: number } {
  const p = action.payload;
  switch (action.type) {
    case 'create_task': {
      const t = createTask(db, { ...p, source: 'copilot' } as any, 'copilot');
      return { result: `Created task #${t.task_id}`, taskId: t.task_id };
    }
    case 'update_task': {
      updateTask(db, p.task_id, p.patch, 'copilot');
      return { result: `Updated task #${p.task_id}`, taskId: p.task_id };
    }
    case 'set_campaign_status': {
      updateCampaign(db, p.campaign_id, { status: p.status, ...(p.rationale ? { notes: p.rationale } : {}) }, 'copilot');
      return { result: `${p.campaign_id} is now ${p.status}` };
    }
    case 'log_decision': {
      const d = logDecision(db, { campaign_id: p.campaign_id, action: p.action, rationale: p.rationale, evidence: p.evidence, source: 'copilot' }, 'copilot');
      return { result: `Logged decision #${d.decision_id}` };
    }
  }
}
