/**
 * Database schema.
 *
 * Three layers:
 *  1. SOURCE tables   - the provided dataset, normalised and de-duplicated on stable IDs at import.
 *  2. APP tables      - what the team creates in the tool (tasks, decisions, bets, settings, audit log).
 *  3. asof_* VIEWS    - point-in-time ("end of selected day, Asia/Kolkata") snapshots. Every dashboard
 *                       number and every copilot answer is computed through these views, so a later
 *                       outcome can never leak into an earlier snapshot.
 *
 * Timestamps are stored as naive IST wall-clock text 'YYYY-MM-DD HH:MM:SS' (dates as 'YYYY-MM-DD'),
 * which makes string comparison equivalent to chronological comparison.
 */
import type { Db } from './db';

export const SCHEMA_VERSION = 3;

export const SOURCE_TABLES = ['event', 'targets', 'campaigns', 'campaign_daily', 'people', 'interactions', 'registrations', 'registration_history', 'checkins'] as const;
export type SourceTable = (typeof SOURCE_TABLES)[number];

const DDL_SOURCE = `
CREATE TABLE IF NOT EXISTS event (
  event_name TEXT, history_start TEXT, history_end TEXT, event_starts_at TEXT, event_ends_at TEXT,
  timezone TEXT, currency TEXT, fictional INTEGER
);
CREATE TABLE IF NOT EXISTS targets (
  target_id INTEGER PRIMARY KEY AUTOINCREMENT,
  effective_at TEXT NOT NULL, target_version TEXT,
  identified_external_people_goal INTEGER, registration_goal INTEGER,
  unique_external_visitors_goal INTEGER, marketing_budget_inr INTEGER
);
CREATE TABLE IF NOT EXISTS campaigns (
  campaign_id TEXT PRIMARY KEY, campaign_name TEXT NOT NULL, channel TEXT, target_audience TEXT, objective TEXT,
  owner_id TEXT, created_at TEXT, planned_start_at TEXT, planned_end_at TEXT,
  origin TEXT NOT NULL DEFAULT 'source'
);
CREATE TABLE IF NOT EXISTS campaign_daily (
  activity_id TEXT PRIMARY KEY, campaign_id TEXT NOT NULL, activity_date TEXT NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0, clicks INTEGER NOT NULL DEFAULT 0, reported_reach INTEGER NOT NULL DEFAULT 0,
  landing_page_sessions INTEGER NOT NULL DEFAULT 0, registration_starts INTEGER NOT NULL DEFAULT 0,
  marketing_spend_inr INTEGER NOT NULL DEFAULT 0, platform TEXT, owner_id TEXT,
  origin TEXT NOT NULL DEFAULT 'source'
);
CREATE TABLE IF NOT EXISTS people (
  person_id TEXT PRIMARY KEY, person_name TEXT, person_type TEXT, first_seen_at TEXT,
  first_touch_source TEXT, first_campaign_id TEXT, owner_id TEXT
);
CREATE TABLE IF NOT EXISTS interactions (
  interaction_id TEXT PRIMARY KEY, person_id TEXT, campaign_id TEXT, occurred_at TEXT,
  event_type TEXT, detail TEXT, owner_id TEXT
);
CREATE TABLE IF NOT EXISTS registrations (
  registration_id TEXT PRIMARY KEY, person_id TEXT, campaign_id TEXT, registered_at TEXT, owner_id TEXT
);
CREATE TABLE IF NOT EXISTS registration_history (
  history_id TEXT PRIMARY KEY, registration_id TEXT, person_id TEXT, campaign_id TEXT,
  effective_at TEXT, status TEXT, owner_id TEXT
);
CREATE TABLE IF NOT EXISTS checkins (
  event_id TEXT PRIMARY KEY, person_id TEXT, registration_id TEXT, campaign_id TEXT,
  occurred_at TEXT, result TEXT, verification TEXT, source TEXT, owner_id TEXT
);
CREATE TABLE IF NOT EXISTS team (
  owner_id TEXT PRIMARY KEY, owner_name TEXT NOT NULL, role TEXT, origin TEXT NOT NULL DEFAULT 'source'
);
CREATE TABLE IF NOT EXISTS source_readme (seq INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT, description TEXT);
CREATE TABLE IF NOT EXISTS field_guide (seq INTEGER PRIMARY KEY AUTOINCREMENT, source_table TEXT, field TEXT, data_type TEXT, meaning TEXT);

CREATE INDEX IF NOT EXISTS ix_daily_campaign_date ON campaign_daily (campaign_id, activity_date);
CREATE INDEX IF NOT EXISTS ix_daily_date ON campaign_daily (activity_date);
CREATE INDEX IF NOT EXISTS ix_people_first_seen ON people (first_seen_at);
CREATE INDEX IF NOT EXISTS ix_people_campaign ON people (first_campaign_id);
CREATE INDEX IF NOT EXISTS ix_inter_person ON interactions (person_id);
CREATE INDEX IF NOT EXISTS ix_inter_campaign_type ON interactions (campaign_id, event_type);
CREATE INDEX IF NOT EXISTS ix_inter_time ON interactions (occurred_at);
CREATE INDEX IF NOT EXISTS ix_reg_person ON registrations (person_id, registered_at);
CREATE INDEX IF NOT EXISTS ix_reg_campaign ON registrations (campaign_id);
CREATE INDEX IF NOT EXISTS ix_reg_time ON registrations (registered_at);
CREATE INDEX IF NOT EXISTS ix_hist_reg_time ON registration_history (registration_id, effective_at);
CREATE INDEX IF NOT EXISTS ix_chk_person ON checkins (person_id);
CREATE INDEX IF NOT EXISTS ix_chk_time ON checkins (occurred_at);
`;

const DDL_APP = `
CREATE TABLE IF NOT EXISTS app_ctx (id INTEGER PRIMARY KEY CHECK (id = 1), as_of_date TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

-- Management layer on top of campaigns (kept separate so re-importing source data never erases decisions).
CREATE TABLE IF NOT EXISTS campaign_mgmt (
  campaign_id TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'active',          -- planned | active | paused | stopped | completed
  decision TEXT,                                  -- scale | change | hold | stop (latest human decision)
  budget_cap_inr INTEGER,                         -- optional per-campaign spend cap set by the team
  notes TEXT,
  updated_at TEXT
);
CREATE TABLE IF NOT EXISTS tasks (
  task_id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT,
  campaign_id TEXT,
  bet_id TEXT,
  owner_id TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'todo',            -- todo | in_progress | blocked | done
  priority TEXT NOT NULL DEFAULT 'medium',        -- high | medium | low
  source TEXT NOT NULL DEFAULT 'manual',          -- manual | copilot | recommendation | seed
  evidence TEXT,                                  -- the data that motivated the task
  expected_impact TEXT,
  created_at TEXT, updated_at TEXT, completed_at TEXT
);
CREATE TABLE IF NOT EXISTS decisions (
  decision_id INTEGER PRIMARY KEY AUTOINCREMENT,
  decided_at TEXT, as_of_date TEXT, campaign_id TEXT, bet_id TEXT,
  action TEXT,                                    -- scale | change | hold | stop
  rationale TEXT, evidence TEXT, decided_by TEXT, source TEXT
);
CREATE TABLE IF NOT EXISTS bets (
  bet_id TEXT PRIMARY KEY,
  sort_order INTEGER,
  name TEXT NOT NULL, thesis TEXT, stance TEXT,   -- double_down | invest | test | deprioritize | reject
  linked_campaign_ids TEXT,                       -- comma separated source campaign ids used as live evidence
  incremental_attendees INTEGER, budget_inr INTEGER, person_weeks REAL, confidence REAL,
  timeline TEXT, test_design TEXT, kpis TEXT,
  critical_variable TEXT, biggest_risk TEXT, early_signal TEXT,
  scale_rule TEXT, change_rule TEXT, stop_rule TEXT, action_if_changes TEXT,
  owner_id TEXT, status TEXT NOT NULL DEFAULT 'planned', updated_at TEXT
);
CREATE TABLE IF NOT EXISTS change_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, actor TEXT, entity TEXT, entity_id TEXT, action TEXT, detail TEXT
);
CREATE TABLE IF NOT EXISTS import_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, imported_at TEXT, source_file TEXT, table_name TEXT,
  rows_read INTEGER, rows_kept INTEGER, exact_duplicates INTEGER, conflicting_duplicates INTEGER, rows_skipped INTEGER
);
CREATE TABLE IF NOT EXISTS dq_duplicates (
  table_name TEXT, record_id TEXT, copies INTEGER, conflict INTEGER
);
CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT, payload TEXT
);
CREATE INDEX IF NOT EXISTS ix_tasks_status ON tasks (status);
CREATE INDEX IF NOT EXISTS ix_tasks_campaign ON tasks (campaign_id);
`;

/** Views are dropped and recreated on every start so their definitions always match the app version. */
export const VIEW_NAMES = [
  'asof_campaign_funnel',
  'asof_kpis',
  'asof_visitors',
  'asof_checkins',
  'asof_registrations',
  'asof_interactions',
  'asof_people',
  'asof_campaign_daily',
  'asof_targets',
  'v_cutoff',
] as const;

const DDL_VIEWS = `
CREATE VIEW v_cutoff AS
  SELECT as_of_date, as_of_date || ' 23:59:59' AS cutoff_ts FROM app_ctx WHERE id = 1;

CREATE VIEW asof_targets AS
  SELECT t.target_id, t.effective_at, t.target_version, t.identified_external_people_goal, t.registration_goal,
         t.unique_external_visitors_goal, t.marketing_budget_inr
  FROM targets t
  WHERE t.effective_at <= (SELECT cutoff_ts FROM v_cutoff)
  ORDER BY t.effective_at DESC, t.target_id DESC
  LIMIT 1;

CREATE VIEW asof_campaign_daily AS
  SELECT d.activity_id, d.campaign_id, c.campaign_name, d.activity_date, d.impressions, d.clicks, d.reported_reach,
         d.landing_page_sessions, d.registration_starts, d.marketing_spend_inr, d.platform, d.owner_id
  FROM campaign_daily d LEFT JOIN campaigns c ON c.campaign_id = d.campaign_id
  WHERE d.activity_date <= (SELECT as_of_date FROM v_cutoff);

CREATE VIEW asof_people AS
  SELECT p.person_id, p.person_name, p.person_type, p.first_seen_at, p.first_touch_source, p.first_campaign_id, p.owner_id
  FROM people p
  WHERE p.first_seen_at <= (SELECT cutoff_ts FROM v_cutoff);

CREATE VIEW asof_interactions AS
  SELECT i.interaction_id, i.person_id, p.person_type, i.campaign_id, i.occurred_at, i.event_type, i.detail, i.owner_id
  FROM interactions i LEFT JOIN people p ON p.person_id = i.person_id
  WHERE i.occurred_at <= (SELECT cutoff_ts FROM v_cutoff);

-- One row per registration created on/before the cutoff, with the latest status version effective on/before the cutoff.
CREATE VIEW asof_registrations AS
  SELECT r.registration_id, r.person_id, p.person_name, p.person_type, r.campaign_id, c.campaign_name, r.registered_at,
         COALESCE(h.status, 'interested') AS status, h.effective_at AS status_since, r.owner_id
  FROM registrations r
  LEFT JOIN people p ON p.person_id = r.person_id
  LEFT JOIN campaigns c ON c.campaign_id = r.campaign_id
  LEFT JOIN registration_history h ON h.history_id = (
    SELECT h2.history_id FROM registration_history h2
    WHERE h2.registration_id = r.registration_id AND h2.effective_at <= (SELECT cutoff_ts FROM v_cutoff)
    ORDER BY h2.effective_at DESC, h2.history_id DESC LIMIT 1)
  WHERE r.registered_at <= (SELECT cutoff_ts FROM v_cutoff);

CREATE VIEW asof_checkins AS
  SELECT k.event_id, k.person_id, p.person_name, p.person_type, k.registration_id, k.campaign_id, k.occurred_at,
         substr(k.occurred_at, 1, 10) AS event_day, k.result, k.verification, k.source,
         CASE WHEN k.result = 'admitted' AND k.verification = 'verified' THEN 1 ELSE 0 END AS is_verified_admission
  FROM checkins k LEFT JOIN people p ON p.person_id = k.person_id
  WHERE k.occurred_at <= (SELECT cutoff_ts FROM v_cutoff);

-- One row per DISTINCT EXTERNAL person with at least one admitted + verified check-in on/before the cutoff.
-- Staff / internal / test people and denied / pending / unverified scans never count.
CREATE VIEW asof_visitors AS
  SELECT k.person_id, p.person_name, p.first_touch_source,
         MIN(k.occurred_at) AS first_admitted_at,
         COUNT(*) AS verified_admissions,
         COUNT(DISTINCT substr(k.occurred_at, 1, 10)) AS days_attended,
         (SELECT r.registration_id FROM registrations r WHERE r.person_id = k.person_id ORDER BY r.registered_at, r.registration_id LIMIT 1) AS registration_id,
         COALESCE((SELECT r.campaign_id FROM registrations r WHERE r.person_id = k.person_id ORDER BY r.registered_at, r.registration_id LIMIT 1), p.first_campaign_id) AS campaign_id,
         CASE WHEN EXISTS (SELECT 1 FROM registrations r WHERE r.person_id = k.person_id) THEN 'registered' ELSE 'walk_in' END AS visitor_type
  FROM checkins k JOIN people p ON p.person_id = k.person_id
  WHERE k.occurred_at <= (SELECT cutoff_ts FROM v_cutoff)
    AND k.result = 'admitted' AND k.verification = 'verified' AND p.person_type = 'external'
  GROUP BY k.person_id;

CREATE VIEW asof_kpis AS
  SELECT
    (SELECT as_of_date FROM v_cutoff) AS as_of_date,
    (SELECT target_version FROM asof_targets) AS target_version,
    (SELECT COUNT(*) FROM asof_people WHERE person_type = 'external') AS identified_external_people,
    (SELECT COUNT(*) FROM asof_people WHERE person_type = 'external' AND first_touch_source = 'campaign') AS identified_via_campaigns,
    (SELECT identified_external_people_goal FROM asof_targets) AS identified_external_people_goal,
    (SELECT COUNT(DISTINCT person_id) FROM asof_registrations WHERE person_type = 'external') AS external_registrations,
    (SELECT registration_goal FROM asof_targets) AS registration_goal,
    (SELECT COUNT(DISTINCT person_id) FROM asof_registrations WHERE person_type = 'external' AND status = 'confirmed') AS confirmed_registrations,
    (SELECT COUNT(DISTINCT person_id) FROM asof_registrations WHERE person_type = 'external' AND status = 'interested') AS pending_interested_registrations,
    (SELECT COUNT(DISTINCT person_id) FROM asof_registrations WHERE person_type = 'external' AND status = 'waitlisted') AS waitlisted_registrations,
    (SELECT COUNT(DISTINCT person_id) FROM asof_registrations WHERE person_type = 'external' AND status = 'cancelled') AS cancelled_registrations,
    (SELECT COUNT(*) FROM asof_visitors) AS verified_external_visitors,
    (SELECT COUNT(*) FROM asof_visitors WHERE visitor_type = 'registered') AS registered_visitors,
    (SELECT COUNT(*) FROM asof_visitors WHERE visitor_type = 'walk_in') AS walk_in_visitors,
    (SELECT unique_external_visitors_goal FROM asof_targets) AS unique_external_visitors_goal,
    (SELECT COALESCE(SUM(marketing_spend_inr), 0) FROM asof_campaign_daily) AS marketing_spend_inr,
    (SELECT marketing_budget_inr FROM asof_targets) AS marketing_budget_inr;

-- One row per campaign: anonymous activity counts, identified-people stages, spend and derived rates, all as of the cutoff.
-- Attribution: registrations.campaign_id = recorded acquisition source. Verified attendees are attributed to the campaign of
-- their registration; walk-ins have no campaign and are excluded here.
CREATE VIEW asof_campaign_funnel AS
  WITH d AS (
    SELECT campaign_id, SUM(impressions) AS impressions, SUM(clicks) AS clicks, SUM(reported_reach) AS reported_reach_sum,
           SUM(landing_page_sessions) AS landing_sessions, SUM(registration_starts) AS anonymous_form_starts,
           SUM(marketing_spend_inr) AS spend_inr, MIN(activity_date) AS first_activity_date, MAX(activity_date) AS last_activity_date
    FROM asof_campaign_daily GROUP BY campaign_id),
  p AS (
    SELECT first_campaign_id AS campaign_id, COUNT(*) AS identified_people
    FROM asof_people WHERE person_type = 'external' AND first_campaign_id IS NOT NULL GROUP BY first_campaign_id),
  s AS (
    SELECT campaign_id, COUNT(DISTINCT person_id) AS identified_form_starters
    FROM asof_interactions WHERE event_type = 'registration_start' AND person_type = 'external' GROUP BY campaign_id),
  r AS (
    SELECT campaign_id,
           COUNT(DISTINCT person_id) AS registrations,
           COUNT(DISTINCT CASE WHEN status = 'confirmed' THEN person_id END) AS confirmed,
           COUNT(DISTINCT CASE WHEN status = 'cancelled' THEN person_id END) AS cancelled,
           COUNT(DISTINCT CASE WHEN status = 'waitlisted' THEN person_id END) AS waitlisted,
           COUNT(DISTINCT CASE WHEN status = 'interested' THEN person_id END) AS pending_interested
    FROM asof_registrations WHERE person_type = 'external' GROUP BY campaign_id),
  v AS (
    SELECT campaign_id, COUNT(*) AS verified_attendees FROM asof_visitors WHERE campaign_id IS NOT NULL GROUP BY campaign_id),
  g AS (
    -- engagement depth among registrants: a pre-event proxy for intent
    SELECT r.campaign_id,
           COUNT(DISTINCT CASE WHEN i.event_type = 'brochure_download' THEN r.person_id END) AS registrants_with_programme_download,
           COUNT(DISTINCT CASE WHEN i.event_type = 'event_question_submitted' THEN r.person_id END) AS registrants_with_question,
           COUNT(DISTINCT CASE WHEN i.event_type = 'opted_out' THEN r.person_id END) AS registrants_opted_out
    FROM asof_registrations r JOIN asof_interactions i ON i.person_id = r.person_id
    WHERE r.person_type = 'external' GROUP BY r.campaign_id),
  f AS (
    SELECT c.campaign_id, c.campaign_name, c.channel, c.owner_id, t.owner_name,
           COALESCE(m.status, 'active') AS status,
           COALESCE(d.spend_inr, 0) AS spend_inr,
           COALESCE(d.impressions, 0) AS impressions, COALESCE(d.clicks, 0) AS clicks,
           COALESCE(d.reported_reach_sum, 0) AS reported_reach_sum,
           COALESCE(d.landing_sessions, 0) AS landing_sessions,
           COALESCE(d.anonymous_form_starts, 0) AS anonymous_form_starts,
           COALESCE(p.identified_people, 0) AS identified_people,
           COALESCE(s.identified_form_starters, 0) AS identified_form_starters,
           COALESCE(r.registrations, 0) AS registrations,
           COALESCE(r.confirmed, 0) AS confirmed,
           COALESCE(r.cancelled, 0) AS cancelled,
           COALESCE(r.waitlisted, 0) AS waitlisted,
           COALESCE(r.pending_interested, 0) AS pending_interested,
           COALESCE(v.verified_attendees, 0) AS verified_attendees,
           COALESCE(g.registrants_with_programme_download, 0) AS registrants_with_programme_download,
           COALESCE(g.registrants_with_question, 0) AS registrants_with_question,
           COALESCE(g.registrants_opted_out, 0) AS registrants_opted_out,
           d.first_activity_date, d.last_activity_date
    FROM campaigns c
    LEFT JOIN team t ON t.owner_id = c.owner_id
    LEFT JOIN campaign_mgmt m ON m.campaign_id = c.campaign_id
    LEFT JOIN d ON d.campaign_id = c.campaign_id
    LEFT JOIN p ON p.campaign_id = c.campaign_id
    LEFT JOIN s ON s.campaign_id = c.campaign_id
    LEFT JOIN r ON r.campaign_id = c.campaign_id
    LEFT JOIN v ON v.campaign_id = c.campaign_id
    LEFT JOIN g ON g.campaign_id = c.campaign_id)
  SELECT f.*,
         ROUND(100.0 * clicks / NULLIF(impressions, 0), 2) AS ctr_pct,
         ROUND(100.0 * landing_sessions / NULLIF(clicks, 0), 2) AS click_to_session_pct,
         ROUND(100.0 * identified_people / NULLIF(landing_sessions, 0), 2) AS session_to_identified_pct,
         ROUND(100.0 * registrations / NULLIF(identified_people, 0), 2) AS identified_to_registered_pct,
         ROUND(100.0 * confirmed / NULLIF(registrations, 0), 2) AS registered_to_confirmed_pct,
         ROUND(100.0 * verified_attendees / NULLIF(confirmed, 0), 2) AS confirmed_to_attended_pct,
         ROUND(100.0 * verified_attendees / NULLIF(registrations, 0), 2) AS show_rate_pct,
         ROUND(100.0 * cancelled / NULLIF(registrations, 0), 2) AS cancel_rate_pct,
         ROUND(100.0 * registrants_with_programme_download / NULLIF(registrations, 0), 2) AS programme_download_rate_pct,
         ROUND(1.0 * spend_inr / NULLIF(registrations, 0), 2) AS cost_per_registration_inr,
         ROUND(1.0 * spend_inr / NULLIF(confirmed, 0), 2) AS cost_per_confirmed_inr,
         ROUND(1.0 * spend_inr / NULLIF(verified_attendees, 0), 2) AS cost_per_verified_attendee_inr
  FROM f;
`;

export function createTables(db: Db): void {
  db.exec(DDL_SOURCE);
  db.exec(DDL_APP);
}

export function recreateViews(db: Db): void {
  for (const v of VIEW_NAMES) db.exec(`DROP VIEW IF EXISTS ${v}`);
  db.exec(DDL_VIEWS);
}

export function initSchema(db: Db): void {
  createTables(db);
  recreateViews(db);
  if (!db.getAsOf()) db.setAsOf('2025-04-20');
  db.run("INSERT INTO settings (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [String(SCHEMA_VERSION)]);
}

export function getSetting<T = unknown>(db: Db, key: string, fallback: T): T {
  const raw = db.scalar<string>('SELECT value FROM settings WHERE key = ?', [key]);
  if (raw == null) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(db: Db, key: string, value: unknown): void {
  db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(value)]);
}
