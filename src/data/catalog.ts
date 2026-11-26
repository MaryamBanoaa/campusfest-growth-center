/**
 * Metric definitions and data dictionary. One place, three readers:
 * the ⓘ tooltips in the UI, the glossary on the Data page, and the AI copilot's system prompt.
 */

export interface MetricDef {
  id: string;
  name: string;
  definition: string;
  formula: string;
  caveat?: string;
}

export const METRICS: MetricDef[] = [
  {
    id: 'identified_external_people',
    name: 'Identified external people',
    definition: 'Distinct people with person_type = external whose first_seen_at is on or before the selected end of day. Includes walk-ins once they appear.',
    formula: "COUNT(*) FROM asof_people WHERE person_type = 'external'",
    caveat: 'Staff, internal and test identities are excluded. 3,500 came through campaigns; walk-ins are first seen on the event days.',
  },
  {
    id: 'external_registrations',
    name: 'External registrations',
    definition: 'Distinct external people with a registration created on or before the cutoff, whatever its current status. This is what the registration goal counts.',
    formula: "COUNT(DISTINCT person_id) FROM asof_registrations WHERE person_type = 'external'",
    caveat: 'A new status version or a second registration is not a new person. Cancelled registrations still count here; use status to exclude them.',
  },
  {
    id: 'confirmed_registrations',
    name: 'Confirmed registrations',
    definition: 'External registrations whose latest status version effective on or before the cutoff is "confirmed".',
    formula: "COUNT(DISTINCT person_id) FROM asof_registrations WHERE person_type = 'external' AND status = 'confirmed'",
    caveat: 'Point-in-time: a registration confirmed on 20 March is not confirmed in a 15 March snapshot.',
  },
  {
    id: 'verified_external_visitors',
    name: 'Verified external visitors',
    definition: 'Distinct external people with at least one check-in that is admitted AND verified on or before the cutoff. This is "people who actually attended".',
    formula: 'COUNT(*) FROM asof_visitors',
    caveat: 'Denied or pending / unverified scans do not count. Staff, internal and test people do not count. Several admissions by one person count once. Exact repeated event IDs are import copies and count once.',
  },
  {
    id: 'show_rate',
    name: 'Show rate',
    definition: 'Verified registered attendees divided by external registrations. Only observable once gates open.',
    formula: 'registered_visitors / external_registrations',
    caveat: 'Walk-ins are excluded from the numerator because they have no registration. "Confirmed show rate" divides by confirmed registrations instead.',
  },
  {
    id: 'plan_implied_show_rate',
    name: 'Plan-implied show rate',
    definition: 'The visitor goal divided by the registration goal of the target version in force. It is the planning assumption used for projections before the event.',
    formula: 'unique_external_visitors_goal / registration_goal',
    caveat: 'An assumption, not an observation.',
  },
  {
    id: 'marketing_spend',
    name: 'Marketing spend',
    definition: 'Net posted marketing ledger amount (debits less credits) with activity_date on or before the cutoff. Whole INR.',
    formula: 'SUM(marketing_spend_inr) FROM asof_campaign_daily',
    caveat: 'Negative rows are vendor credits and reduce spend on their posting date. Tax is not modelled. Budget is the limit in the target version in force.',
  },
  {
    id: 'cost_per_registration',
    name: 'Cost per registration',
    definition: 'Marketing spend divided by external registrations (campaign level: the campaign\'s spend divided by registrations whose recorded acquisition source is that campaign).',
    formula: 'spend_inr / registrations',
  },
  {
    id: 'cost_per_confirmed',
    name: 'Cost per confirmed registration',
    definition: 'Marketing spend divided by currently confirmed external registrations.',
    formula: 'spend_inr / confirmed',
  },
  {
    id: 'cost_per_verified_attendee',
    name: 'Cost per verified attendee (campaign)',
    definition: 'A campaign\'s spend divided by verified attendees whose registration names that campaign as acquisition source.',
    formula: 'spend_inr / verified_attendees',
    caveat: 'Attribution is the recorded acquisition source (which equals first touch in this dataset). It shows association, not proven incremental attendance. Walk-ins carry no campaign.',
  },
  {
    id: 'blended_cost_per_visitor',
    name: 'Blended cost per verified visitor',
    definition: 'All marketing spend divided by all verified external visitors, walk-ins included.',
    formula: 'marketing_spend_inr / verified_external_visitors',
  },
  {
    id: 'efficiency_index',
    name: 'Efficiency index',
    definition: 'A campaign\'s share of the outcome divided by its share of spend. Outcome = verified attendees after gates open, confirmed registrations before. 1.0 means it pulls exactly its weight.',
    formula: '(campaign outcome / total outcome) / (campaign spend / total spend)',
  },
  {
    id: 'programme_download_rate',
    name: 'Programme-download rate',
    definition: 'Share of a campaign\'s registrants who downloaded the event programme. A pre-event proxy for intent.',
    formula: 'registrants_with_programme_download / registrations',
    caveat: 'A correlation observed across campaigns in this dataset (low-download campaigns had the lowest show rates). Inside a single campaign the effect is small and mixed, so it is a campaign-level signal, not a person-level predictor.',
  },
  {
    id: 'ctr',
    name: 'Click-through rate',
    definition: 'Clicks divided by impressions. Both are anonymous event counts.',
    formula: 'clicks / impressions',
    caveat: 'Not people. Reported reach is a daily figure and cannot be summed into unique people.',
  },
];

export const METRIC_HELP: Record<string, string> = Object.fromEntries(METRICS.map((m) => [m.id, `${m.definition}${m.caveat ? ` ${m.caveat}` : ''}`]));

export interface TableDoc {
  name: string;
  kind: 'as-of view' | 'source table' | 'app table';
  description: string;
  columns: string;
}

export const DATA_DICTIONARY: TableDoc[] = [
  {
    name: 'asof_kpis',
    kind: 'as-of view',
    description: 'ONE row of headline numbers at the as-of date: counts, goals of the target version in force, spend and budget.',
    columns:
      'as_of_date, target_version, identified_external_people, identified_via_campaigns, identified_external_people_goal, external_registrations, registration_goal, confirmed_registrations, pending_interested_registrations, waitlisted_registrations, cancelled_registrations, verified_external_visitors, registered_visitors, walk_in_visitors, unique_external_visitors_goal, marketing_spend_inr, marketing_budget_inr',
  },
  {
    name: 'asof_campaign_funnel',
    kind: 'as-of view',
    description: 'One row per campaign at the as-of date: spend, anonymous event counts, distinct external people at each stage, and derived rates (percent) and unit costs (INR). EXTERNAL people only.',
    columns:
      'campaign_id, campaign_name, channel, owner_id, owner_name, status, spend_inr, impressions, clicks, reported_reach_sum, landing_sessions, anonymous_form_starts, identified_people, identified_form_starters, registrations, confirmed, cancelled, waitlisted, pending_interested, verified_attendees, registrants_with_programme_download, registrants_with_question, registrants_opted_out, first_activity_date, last_activity_date, ctr_pct, click_to_session_pct, session_to_identified_pct, identified_to_registered_pct, registered_to_confirmed_pct, confirmed_to_attended_pct, show_rate_pct, cancel_rate_pct, programme_download_rate_pct, cost_per_registration_inr, cost_per_confirmed_inr, cost_per_verified_attendee_inr',
  },
  {
    name: 'asof_registrations',
    kind: 'as-of view',
    description: 'One row per registration created on/before the cutoff, with its status as of the cutoff (latest history version effective on/before it). Includes internal registrations: filter person_type = \'external\'.',
    columns: 'registration_id, person_id, person_name, person_type, campaign_id, campaign_name, registered_at, status (interested | confirmed | waitlisted | cancelled), status_since, owner_id',
  },
  {
    name: 'asof_visitors',
    kind: 'as-of view',
    description: 'One row per DISTINCT EXTERNAL person with at least one admitted + verified check-in on/before the cutoff. This is the attendance truth.',
    columns: 'person_id, person_name, first_touch_source, first_admitted_at, verified_admissions, days_attended, registration_id, campaign_id (NULL for walk-ins), visitor_type (registered | walk_in)',
  },
  {
    name: 'asof_checkins',
    kind: 'as-of view',
    description: 'Every de-duplicated gate event on/before the cutoff, all person types and all results.',
    columns: 'event_id, person_id, person_name, person_type, registration_id, campaign_id, occurred_at, event_day, result (admitted | denied | pending), verification (verified | unverified), source (scanner | manual), is_verified_admission (1/0)',
  },
  {
    name: 'asof_people',
    kind: 'as-of view',
    description: 'People first seen on/before the cutoff.',
    columns: 'person_id, person_name, person_type (external | internal | staff | test), first_seen_at, first_touch_source (campaign | walk_in | internal_registration | event_access), first_campaign_id, owner_id',
  },
  {
    name: 'asof_interactions',
    kind: 'as-of view',
    description: 'Identified engagement actions on/before the cutoff.',
    columns: 'interaction_id, person_id, person_type, campaign_id, occurred_at, event_type (page_visit | brochure_download | registration_start | event_question_submitted | nurture_email_sent | nurture_email_opened | nurture_email_clicked | opted_out), detail, owner_id',
  },
  {
    name: 'asof_campaign_daily',
    kind: 'as-of view',
    description: 'Daily anonymous campaign activity and ledger spend with activity_date on/before the as-of date.',
    columns: 'activity_id, campaign_id, campaign_name, activity_date, impressions, clicks, reported_reach, landing_page_sessions, registration_starts, marketing_spend_inr, platform, owner_id',
  },
  { name: 'asof_targets', kind: 'as-of view', description: 'The single target version in force at the cutoff.', columns: 'target_id, effective_at, target_version, identified_external_people_goal, registration_goal, unique_external_visitors_goal, marketing_budget_inr' },
  { name: 'event', kind: 'source table', description: 'One row describing the event and the covered history window.', columns: 'event_name, history_start, history_end, event_starts_at, event_ends_at, timezone, currency, fictional' },
  { name: 'targets', kind: 'source table', description: 'All dated target versions (goals and approved marketing budget).', columns: 'target_id, effective_at, target_version, identified_external_people_goal, registration_goal, unique_external_visitors_goal, marketing_budget_inr' },
  { name: 'campaigns', kind: 'source table', description: 'Campaign dimension.', columns: 'campaign_id, campaign_name, channel, target_audience, objective, owner_id, created_at, planned_start_at, planned_end_at, origin (source | app)' },
  { name: 'campaign_daily', kind: 'source table', description: 'All daily activity rows, NOT limited by the as-of date (use for explicit date ranges).', columns: 'activity_id, campaign_id, activity_date, impressions, clicks, reported_reach, landing_page_sessions, registration_starts, marketing_spend_inr, platform, owner_id, origin' },
  { name: 'people', kind: 'source table', description: 'All identities, NOT limited by the as-of date.', columns: 'person_id, person_name, person_type, first_seen_at, first_touch_source, first_campaign_id, owner_id' },
  { name: 'interactions', kind: 'source table', description: 'All identified engagement actions, not date-limited.', columns: 'interaction_id, person_id, campaign_id, occurred_at, event_type, detail, owner_id' },
  { name: 'registrations', kind: 'source table', description: 'All registrations, not date-limited. No status here: status lives in registration_history.', columns: 'registration_id, person_id, campaign_id, registered_at, owner_id' },
  { name: 'registration_history', kind: 'source table', description: 'Full-state status versions per registration.', columns: 'history_id, registration_id, person_id, campaign_id, effective_at, status, owner_id' },
  { name: 'checkins', kind: 'source table', description: 'All gate events, not date-limited.', columns: 'event_id, person_id, registration_id, campaign_id, occurred_at, result, verification, source, owner_id' },
  { name: 'team', kind: 'source table', description: 'Owner dictionary.', columns: 'owner_id, owner_name, role, origin' },
  { name: 'tasks', kind: 'app table', description: 'Execution tracker.', columns: 'task_id, title, description, campaign_id, bet_id, owner_id, due_date, status (todo | in_progress | blocked | done), priority (high | medium | low), source (manual | copilot | recommendation | seed), evidence, expected_impact, created_at, updated_at, completed_at' },
  { name: 'decisions', kind: 'app table', description: 'Decision log.', columns: 'decision_id, decided_at, as_of_date, campaign_id, bet_id, action (scale | change | hold | stop), rationale, evidence, decided_by, source' },
  { name: 'bets', kind: 'app table', description: 'The five strategic bets for the next edition with their thresholds. Plan content written by the team, not measured data.', columns: 'bet_id, sort_order, name, thesis, stance, linked_campaign_ids, incremental_attendees, budget_inr, person_weeks, confidence, timeline, test_design, kpis, critical_variable, biggest_risk, early_signal, scale_rule, change_rule, stop_rule, action_if_changes, owner_id, status' },
  { name: 'campaign_mgmt', kind: 'app table', description: 'Management state per campaign.', columns: 'campaign_id, status (planned | active | paused | stopped | completed), decision, budget_cap_inr, notes, updated_at' },
  { name: 'change_log', kind: 'app table', description: 'Audit trail of every edit made in the tool.', columns: 'id, at, actor (user | copilot | system), entity, entity_id, action, detail' },
  { name: 'import_log', kind: 'app table', description: 'Row counts from the last data import, including duplicates dropped per table.', columns: 'imported_at, source_file, table_name, rows_read, rows_kept, exact_duplicates, conflicting_duplicates, rows_skipped' },
  { name: 'dq_duplicates', kind: 'app table', description: 'Stable IDs that appeared more than once in the import.', columns: 'table_name, record_id, copies, conflict' },
];

/** What the dataset does NOT contain. The copilot uses this list to refuse honestly instead of guessing. */
export const NOT_IN_DATA: string[] = [
  'Demographics of people: age, gender, college, course, year, city or location',
  'Which college or club a person belongs to, and how many ambassadors, colleges, creators or communities each campaign used',
  'Ad creatives, messages, email subject lines or content of any campaign',
  'Unique (de-duplicated) reach or unique people behind impressions, clicks and sessions',
  'Revenue, ticket prices, sponsorship income, or any cost other than marketing ledger spend (no staff, venue or production cost)',
  'Why a person cancelled, did not attend, was denied at the gate or was waitlisted (only the status, not the reason)',
  'Satisfaction, NPS, feedback or what people did inside the event',
  'Weather, competing events, exam dates or any external factor',
  'Experiments or hold-out groups, so causal / incremental impact of a campaign or of the nurture emails cannot be proven',
  'Venue capacity, gate lane counts or queue times (only timestamps of gate events)',
  'Anything after the end of the covered history window, and any earlier edition for year-on-year comparison',
];
