/**
 * All writes go through this module. Each mutation is validated, applied in one transaction and
 * recorded in change_log, so the team (and the copilot) can always see what changed and when.
 */
import type { Db } from './db';
import { nowIst } from './ingest';

export type Actor = 'user' | 'copilot' | 'system';

function log(db: Db, actor: Actor, entity: string, entityId: string | number, action: string, detail: unknown): void {
  db.run('INSERT INTO change_log (at, actor, entity, entity_id, action, detail) VALUES (?, ?, ?, ?, ?, ?)', [nowIst(), actor, entity, String(entityId), action, typeof detail === 'string' ? detail : JSON.stringify(detail)]);
}

const isDate = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const clean = (s: unknown): string | null => {
  if (s == null) return null;
  const t = String(s).trim();
  return t === '' ? null : t;
};

// ---------------------------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------------------------
export const TASK_STATUSES = ['todo', 'in_progress', 'blocked', 'done'] as const;
export const TASK_PRIORITIES = ['high', 'medium', 'low'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export interface Task {
  task_id: number;
  title: string;
  description: string | null;
  campaign_id: string | null;
  bet_id: string | null;
  owner_id: string | null;
  due_date: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  source: string;
  evidence: string | null;
  expected_impact: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  // joined
  campaign_name?: string | null;
  owner_name?: string | null;
  bet_name?: string | null;
}

export interface TaskInput {
  title: string;
  description?: string | null;
  campaign_id?: string | null;
  bet_id?: string | null;
  owner_id?: string | null;
  due_date?: string | null;
  status?: TaskStatus;
  priority?: TaskPriority;
  source?: string;
  evidence?: string | null;
  expected_impact?: string | null;
}

export function validateTaskInput(db: Db, input: TaskInput): string[] {
  const errors: string[] = [];
  if (!clean(input.title)) errors.push('A task needs a title.');
  if (input.due_date != null && input.due_date !== '' && !isDate(input.due_date)) errors.push('Due date must be YYYY-MM-DD.');
  if (input.status && !TASK_STATUSES.includes(input.status)) errors.push(`Status must be one of ${TASK_STATUSES.join(', ')}.`);
  if (input.priority && !TASK_PRIORITIES.includes(input.priority)) errors.push(`Priority must be one of ${TASK_PRIORITIES.join(', ')}.`);
  if (clean(input.campaign_id) && !db.get('SELECT 1 FROM campaigns WHERE campaign_id = ?', [input.campaign_id])) errors.push(`Unknown campaign "${input.campaign_id}".`);
  if (clean(input.owner_id) && !db.get('SELECT 1 FROM team WHERE owner_id = ?', [input.owner_id])) errors.push(`Unknown owner "${input.owner_id}".`);
  if (clean(input.bet_id) && !db.get('SELECT 1 FROM bets WHERE bet_id = ?', [input.bet_id])) errors.push(`Unknown bet "${input.bet_id}".`);
  return errors;
}

export function createTask(db: Db, input: TaskInput, actor: Actor = 'user'): Task {
  const errors = validateTaskInput(db, input);
  if (errors.length) throw new Error(errors.join(' '));
  const now = nowIst();
  const status = input.status ?? 'todo';
  return db.transaction(() => {
    db.run(
      `INSERT INTO tasks (title, description, campaign_id, bet_id, owner_id, due_date, status, priority, source, evidence, expected_impact, created_at, updated_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        clean(input.title),
        clean(input.description),
        clean(input.campaign_id),
        clean(input.bet_id),
        clean(input.owner_id),
        clean(input.due_date),
        status,
        input.priority ?? 'medium',
        input.source ?? (actor === 'copilot' ? 'copilot' : 'manual'),
        clean(input.evidence),
        clean(input.expected_impact),
        now,
        now,
        status === 'done' ? now : null,
      ],
    );
    const id = db.lastInsertId();
    log(db, actor, 'task', id, 'create', { title: input.title, owner_id: input.owner_id ?? null, due_date: input.due_date ?? null, campaign_id: input.campaign_id ?? null });
    return getTask(db, id)!;
  });
}

export function updateTask(db: Db, taskId: number, patch: Partial<TaskInput>, actor: Actor = 'user'): Task {
  const existing = getTask(db, taskId);
  if (!existing) throw new Error(`Task ${taskId} not found.`);
  const merged: TaskInput = { ...existing, ...patch } as TaskInput;
  const errors = validateTaskInput(db, merged);
  if (errors.length) throw new Error(errors.join(' '));
  const now = nowIst();
  const fields = ['title', 'description', 'campaign_id', 'bet_id', 'owner_id', 'due_date', 'status', 'priority', 'evidence', 'expected_impact'] as const;
  const sets: string[] = [];
  const vals: any[] = [];
  const changed: Record<string, unknown> = {};
  for (const f of fields) {
    if (f in patch) {
      const v = f === 'status' || f === 'priority' ? (patch as any)[f] : clean((patch as any)[f]);
      if (v !== (existing as any)[f]) {
        sets.push(`${f} = ?`);
        vals.push(v);
        changed[f] = v;
      }
    }
  }
  if (!sets.length) return existing;
  if ('status' in changed) {
    sets.push('completed_at = ?');
    vals.push(changed.status === 'done' ? now : null);
  }
  sets.push('updated_at = ?');
  vals.push(now);
  return db.transaction(() => {
    db.run(`UPDATE tasks SET ${sets.join(', ')} WHERE task_id = ?`, [...vals, taskId]);
    log(db, actor, 'task', taskId, 'update', changed);
    return getTask(db, taskId)!;
  });
}

export function deleteTask(db: Db, taskId: number, actor: Actor = 'user'): void {
  const existing = getTask(db, taskId);
  if (!existing) return;
  db.transaction(() => {
    db.run('DELETE FROM tasks WHERE task_id = ?', [taskId]);
    log(db, actor, 'task', taskId, 'delete', { title: existing.title });
  });
}

const TASK_SELECT = `SELECT t.*, c.campaign_name, m.owner_name, b.name AS bet_name
  FROM tasks t LEFT JOIN campaigns c ON c.campaign_id = t.campaign_id LEFT JOIN team m ON m.owner_id = t.owner_id LEFT JOIN bets b ON b.bet_id = t.bet_id`;

export function getTask(db: Db, taskId: number): Task | undefined {
  return db.get<Task>(`${TASK_SELECT} WHERE t.task_id = ?`, [taskId]);
}

export function listTasks(db: Db, filter: { status?: string | null; owner_id?: string | null; campaign_id?: string | null; bet_id?: string | null; overdueOn?: string | null } = {}): Task[] {
  const where: string[] = [];
  const params: any[] = [];
  if (filter.status) {
    where.push('t.status = ?');
    params.push(filter.status);
  }
  if (filter.owner_id) {
    where.push('t.owner_id = ?');
    params.push(filter.owner_id);
  }
  if (filter.campaign_id) {
    where.push('t.campaign_id = ?');
    params.push(filter.campaign_id);
  }
  if (filter.bet_id) {
    where.push('t.bet_id = ?');
    params.push(filter.bet_id);
  }
  if (filter.overdueOn) {
    where.push("t.status <> 'done' AND t.due_date IS NOT NULL AND t.due_date < ?");
    params.push(filter.overdueOn);
  }
  return db.all<Task>(
    `${TASK_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ORDER BY CASE t.status WHEN 'blocked' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'todo' THEN 2 ELSE 3 END,
              CASE t.priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, COALESCE(t.due_date, '9999-12-31'), t.task_id`,
    params,
  );
}

// ---------------------------------------------------------------------------------------------
// Team
// ---------------------------------------------------------------------------------------------
export interface TeamMember {
  owner_id: string;
  owner_name: string;
  role: string | null;
  origin: string;
}
export function listTeam(db: Db): TeamMember[] {
  return db.all<TeamMember>('SELECT owner_id, owner_name, role, origin FROM team ORDER BY owner_id');
}
export function addTeamMember(db: Db, name: string, role: string | null, actor: Actor = 'user'): TeamMember {
  const nm = clean(name);
  if (!nm) throw new Error('A team member needs a name.');
  const ids = db.all<{ owner_id: string }>('SELECT owner_id FROM team').map((r) => r.owner_id);
  let n = 1;
  while (ids.includes(`T${String(n).padStart(2, '0')}`)) n++;
  const id = `T${String(n).padStart(2, '0')}`;
  db.transaction(() => {
    db.run("INSERT INTO team (owner_id, owner_name, role, origin) VALUES (?, ?, ?, 'app')", [id, nm, clean(role)]);
    log(db, actor, 'team', id, 'create', { owner_name: nm, role });
  });
  return { owner_id: id, owner_name: nm, role: clean(role), origin: 'app' };
}

// ---------------------------------------------------------------------------------------------
// Campaigns (metadata + management state)
// ---------------------------------------------------------------------------------------------
export const CAMPAIGN_STATUSES = ['planned', 'active', 'paused', 'stopped', 'completed'] as const;

export interface CampaignRecord {
  campaign_id: string;
  campaign_name: string;
  channel: string | null;
  target_audience: string | null;
  objective: string | null;
  owner_id: string | null;
  owner_name: string | null;
  created_at: string | null;
  planned_start_at: string | null;
  planned_end_at: string | null;
  origin: string;
  status: string;
  decision: string | null;
  budget_cap_inr: number | null;
  notes: string | null;
}

export function listCampaigns(db: Db): CampaignRecord[] {
  return db.all<CampaignRecord>(
    `SELECT c.*, t.owner_name, COALESCE(m.status, 'active') AS status, m.decision, m.budget_cap_inr, m.notes
     FROM campaigns c LEFT JOIN team t ON t.owner_id = c.owner_id LEFT JOIN campaign_mgmt m ON m.campaign_id = c.campaign_id ORDER BY c.campaign_id`,
  );
}

export interface CampaignInput {
  campaign_name?: string;
  channel?: string | null;
  target_audience?: string | null;
  objective?: string | null;
  owner_id?: string | null;
  planned_start_at?: string | null;
  planned_end_at?: string | null;
  status?: string;
  decision?: string | null;
  budget_cap_inr?: number | null;
  notes?: string | null;
}

export function createCampaign(db: Db, input: CampaignInput & { campaign_name: string }, actor: Actor = 'user'): CampaignRecord {
  const name = clean(input.campaign_name);
  if (!name) throw new Error('A campaign needs a name.');
  if (clean(input.owner_id) && !db.get('SELECT 1 FROM team WHERE owner_id = ?', [input.owner_id])) throw new Error(`Unknown owner "${input.owner_id}".`);
  const ids = db.all<{ campaign_id: string }>('SELECT campaign_id FROM campaigns').map((r) => r.campaign_id);
  let n = 1;
  while (ids.includes(`C${String(n).padStart(2, '0')}`)) n++;
  const id = `C${String(n).padStart(2, '0')}`;
  db.transaction(() => {
    db.run(
      `INSERT INTO campaigns (campaign_id, campaign_name, channel, target_audience, objective, owner_id, created_at, planned_start_at, planned_end_at, origin)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'app')`,
      [id, name, clean(input.channel), clean(input.target_audience), clean(input.objective), clean(input.owner_id), nowIst(), clean(input.planned_start_at), clean(input.planned_end_at)],
    );
    db.run('INSERT INTO campaign_mgmt (campaign_id, status, budget_cap_inr, notes, updated_at) VALUES (?, ?, ?, ?, ?)', [id, input.status ?? 'planned', input.budget_cap_inr ?? null, clean(input.notes), nowIst()]);
    log(db, actor, 'campaign', id, 'create', { campaign_name: name, channel: input.channel ?? null });
  });
  return listCampaigns(db).find((c) => c.campaign_id === id)!;
}

export function updateCampaign(db: Db, campaignId: string, patch: CampaignInput, actor: Actor = 'user'): CampaignRecord {
  const existing = listCampaigns(db).find((c) => c.campaign_id === campaignId);
  if (!existing) throw new Error(`Campaign ${campaignId} not found.`);
  if (patch.status && !CAMPAIGN_STATUSES.includes(patch.status as any)) throw new Error(`Status must be one of ${CAMPAIGN_STATUSES.join(', ')}.`);
  if (clean(patch.owner_id) && !db.get('SELECT 1 FROM team WHERE owner_id = ?', [patch.owner_id])) throw new Error(`Unknown owner "${patch.owner_id}".`);
  if (patch.budget_cap_inr != null && (!Number.isFinite(patch.budget_cap_inr) || patch.budget_cap_inr < 0)) throw new Error('Budget cap must be a non-negative number.');
  const coreFields = ['campaign_name', 'channel', 'target_audience', 'objective', 'owner_id', 'planned_start_at', 'planned_end_at'] as const;
  const mgmtFields = ['status', 'decision', 'budget_cap_inr', 'notes'] as const;
  const changed: Record<string, unknown> = {};
  db.transaction(() => {
    for (const f of coreFields) {
      if (f in patch) {
        const v = clean((patch as any)[f]);
        if (f === 'campaign_name' && !v) throw new Error('A campaign needs a name.');
        if (v !== (existing as any)[f]) {
          db.run(`UPDATE campaigns SET ${f} = ? WHERE campaign_id = ?`, [v, campaignId]);
          changed[f] = v;
        }
      }
    }
    db.run("INSERT OR IGNORE INTO campaign_mgmt (campaign_id, status) VALUES (?, 'active')", [campaignId]);
    for (const f of mgmtFields) {
      if (f in patch) {
        const v = f === 'budget_cap_inr' ? ((patch as any)[f] == null || (patch as any)[f] === '' ? null : Math.round(Number((patch as any)[f]))) : clean((patch as any)[f]);
        if (v !== (existing as any)[f]) {
          db.run(`UPDATE campaign_mgmt SET ${f} = ?, updated_at = ? WHERE campaign_id = ?`, [v, nowIst(), campaignId]);
          changed[f] = v;
        }
      }
    }
    if (Object.keys(changed).length) log(db, actor, 'campaign', campaignId, 'update', changed);
  });
  return listCampaigns(db).find((c) => c.campaign_id === campaignId)!;
}

// ---------------------------------------------------------------------------------------------
// Daily campaign activity (source rows the team can add to or correct)
// ---------------------------------------------------------------------------------------------
export interface DailyRow {
  activity_id: string;
  campaign_id: string;
  activity_date: string;
  impressions: number;
  clicks: number;
  reported_reach: number;
  landing_page_sessions: number;
  registration_starts: number;
  marketing_spend_inr: number;
  platform: string | null;
  owner_id: string | null;
  origin: string;
}
const DAILY_NUMERIC = ['impressions', 'clicks', 'reported_reach', 'landing_page_sessions', 'registration_starts', 'marketing_spend_inr'] as const;

export function listDaily(db: Db, campaignId: string): DailyRow[] {
  return db.all<DailyRow>('SELECT * FROM campaign_daily WHERE campaign_id = ? ORDER BY activity_date DESC, activity_id DESC', [campaignId]);
}

export function upsertDaily(db: Db, input: Partial<DailyRow> & { campaign_id: string; activity_date: string }, actor: Actor = 'user'): DailyRow {
  if (!db.get('SELECT 1 FROM campaigns WHERE campaign_id = ?', [input.campaign_id])) throw new Error(`Unknown campaign "${input.campaign_id}".`);
  if (!isDate(input.activity_date)) throw new Error('Activity date must be YYYY-MM-DD.');
  const nums: Record<string, number> = {};
  for (const f of DAILY_NUMERIC) {
    const raw = (input as any)[f];
    const v = raw == null || raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(v)) throw new Error(`${f} must be a number.`);
    if (f !== 'marketing_spend_inr' && v < 0) throw new Error(`${f} cannot be negative.`);
    nums[f] = Math.round(v);
  }
  return db.transaction(() => {
    const existing = input.activity_id ? db.get<DailyRow>('SELECT * FROM campaign_daily WHERE activity_id = ?', [input.activity_id]) : undefined;
    if (existing) {
      db.run(
        `UPDATE campaign_daily SET campaign_id = ?, activity_date = ?, impressions = ?, clicks = ?, reported_reach = ?, landing_page_sessions = ?,
           registration_starts = ?, marketing_spend_inr = ?, platform = ? WHERE activity_id = ?`,
        [input.campaign_id, input.activity_date, nums.impressions, nums.clicks, nums.reported_reach, nums.landing_page_sessions, nums.registration_starts, nums.marketing_spend_inr, clean(input.platform) ?? existing.platform, existing.activity_id],
      );
      const changed: Record<string, unknown> = {};
      for (const f of DAILY_NUMERIC) if ((existing as any)[f] !== nums[f]) changed[f] = { from: (existing as any)[f], to: nums[f] };
      if (existing.activity_date !== input.activity_date) changed.activity_date = { from: existing.activity_date, to: input.activity_date };
      log(db, actor, 'campaign_daily', existing.activity_id, 'update', changed);
      return db.get<DailyRow>('SELECT * FROM campaign_daily WHERE activity_id = ?', [existing.activity_id])!;
    }
    const base = `AD-${input.campaign_id}-${input.activity_date.slice(5, 7)}${input.activity_date.slice(8, 10)}`;
    let id = input.activity_id ?? base;
    let n = 2;
    while (db.get('SELECT 1 FROM campaign_daily WHERE activity_id = ?', [id])) id = `${base}-${n++}`;
    const ownerId = db.scalar<string>('SELECT owner_id FROM campaigns WHERE campaign_id = ?', [input.campaign_id]);
    db.run(
      `INSERT INTO campaign_daily (activity_id, campaign_id, activity_date, impressions, clicks, reported_reach, landing_page_sessions, registration_starts, marketing_spend_inr, platform, owner_id, origin)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'app')`,
      [id, input.campaign_id, input.activity_date, nums.impressions, nums.clicks, nums.reported_reach, nums.landing_page_sessions, nums.registration_starts, nums.marketing_spend_inr, clean(input.platform) ?? 'manual entry', ownerId],
    );
    log(db, actor, 'campaign_daily', id, 'create', { campaign_id: input.campaign_id, activity_date: input.activity_date, ...nums });
    return db.get<DailyRow>('SELECT * FROM campaign_daily WHERE activity_id = ?', [id])!;
  });
}

export function deleteDaily(db: Db, activityId: string, actor: Actor = 'user'): void {
  const existing = db.get<DailyRow>('SELECT * FROM campaign_daily WHERE activity_id = ?', [activityId]);
  if (!existing) return;
  db.transaction(() => {
    db.run('DELETE FROM campaign_daily WHERE activity_id = ?', [activityId]);
    log(db, actor, 'campaign_daily', activityId, 'delete', { campaign_id: existing.campaign_id, activity_date: existing.activity_date, marketing_spend_inr: existing.marketing_spend_inr });
  });
}

// ---------------------------------------------------------------------------------------------
// Targets and budget (versioned: a new version takes effect from its date, older snapshots keep the old one)
// ---------------------------------------------------------------------------------------------
export interface TargetInput {
  effective_at: string;
  target_version?: string | null;
  identified_external_people_goal?: number | null;
  registration_goal?: number | null;
  unique_external_visitors_goal?: number | null;
  marketing_budget_inr?: number | null;
}
const TARGET_NUMERIC = ['identified_external_people_goal', 'registration_goal', 'unique_external_visitors_goal', 'marketing_budget_inr'] as const;

function normaliseTarget(input: TargetInput): any[] {
  const eff = /^\d{4}-\d{2}-\d{2}$/.test(input.effective_at) ? `${input.effective_at} 09:00:00` : input.effective_at;
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(eff)) throw new Error('Effective date must be YYYY-MM-DD.');
  const nums = TARGET_NUMERIC.map((f) => {
    const raw = (input as any)[f];
    if (raw == null || raw === '') return null;
    const v = Number(raw);
    if (!Number.isFinite(v) || v < 0) throw new Error(`${f} must be a non-negative number.`);
    return Math.round(v);
  });
  return [eff, clean(input.target_version), ...nums];
}

export function addTargetVersion(db: Db, input: TargetInput, actor: Actor = 'user'): number {
  const vals = normaliseTarget(input);
  return db.transaction(() => {
    db.run('INSERT INTO targets (effective_at, target_version, identified_external_people_goal, registration_goal, unique_external_visitors_goal, marketing_budget_inr) VALUES (?, ?, ?, ?, ?, ?)', vals);
    const id = db.lastInsertId();
    log(db, actor, 'targets', id, 'create', input);
    return id;
  });
}

export function updateTargetVersion(db: Db, targetId: number, input: TargetInput, actor: Actor = 'user'): void {
  const vals = normaliseTarget(input);
  db.transaction(() => {
    db.run('UPDATE targets SET effective_at = ?, target_version = ?, identified_external_people_goal = ?, registration_goal = ?, unique_external_visitors_goal = ?, marketing_budget_inr = ? WHERE target_id = ?', [...vals, targetId]);
    log(db, actor, 'targets', targetId, 'update', input);
  });
}

export function deleteTargetVersion(db: Db, targetId: number, actor: Actor = 'user'): void {
  if (Number(db.scalar('SELECT COUNT(*) FROM targets') ?? 0) <= 1) throw new Error('At least one target version must remain.');
  db.transaction(() => {
    db.run('DELETE FROM targets WHERE target_id = ?', [targetId]);
    log(db, actor, 'targets', targetId, 'delete', {});
  });
}

// ---------------------------------------------------------------------------------------------
// Decisions log
// ---------------------------------------------------------------------------------------------
export interface Decision {
  decision_id: number;
  decided_at: string;
  as_of_date: string | null;
  campaign_id: string | null;
  bet_id: string | null;
  action: string;
  rationale: string | null;
  evidence: string | null;
  decided_by: string | null;
  source: string | null;
  campaign_name?: string | null;
}

export function logDecision(db: Db, input: { campaign_id?: string | null; bet_id?: string | null; action: string; rationale?: string | null; evidence?: string | null; as_of_date?: string | null; decided_by?: string | null; source?: string }, actor: Actor = 'user'): Decision {
  if (!['scale', 'change', 'hold', 'stop'].includes(input.action)) throw new Error('Decision must be scale, change, hold or stop.');
  if (clean(input.campaign_id) && !db.get('SELECT 1 FROM campaigns WHERE campaign_id = ?', [input.campaign_id])) throw new Error(`Unknown campaign "${input.campaign_id}".`);
  return db.transaction(() => {
    db.run('INSERT INTO decisions (decided_at, as_of_date, campaign_id, bet_id, action, rationale, evidence, decided_by, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
      nowIst(),
      input.as_of_date ?? db.getAsOf(),
      clean(input.campaign_id),
      clean(input.bet_id),
      input.action,
      clean(input.rationale),
      clean(input.evidence),
      clean(input.decided_by) ?? (actor === 'copilot' ? 'Copilot (confirmed by user)' : 'Growth lead'),
      input.source ?? actor,
    ]);
    const id = db.lastInsertId();
    if (clean(input.campaign_id)) {
      db.run("INSERT OR IGNORE INTO campaign_mgmt (campaign_id, status) VALUES (?, 'active')", [input.campaign_id]);
      db.run('UPDATE campaign_mgmt SET decision = ?, updated_at = ? WHERE campaign_id = ?', [input.action, nowIst(), input.campaign_id]);
    }
    log(db, actor, 'decision', id, 'create', { campaign_id: input.campaign_id ?? null, action: input.action });
    return listDecisions(db).find((d) => d.decision_id === id)!;
  });
}

export function listDecisions(db: Db): Decision[] {
  return db.all<Decision>('SELECT d.*, c.campaign_name FROM decisions d LEFT JOIN campaigns c ON c.campaign_id = d.campaign_id ORDER BY d.decision_id DESC');
}

// ---------------------------------------------------------------------------------------------
// Generic source-table editing (Data page) - lets a reviewer change ANY record and watch analytics move.
// ---------------------------------------------------------------------------------------------
export const EDITABLE_TABLES: Record<string, { pk: string; label: string }> = {
  campaign_daily: { pk: 'activity_id', label: 'Daily Marketing' },
  targets: { pk: 'target_id', label: 'Targets' },
  campaigns: { pk: 'campaign_id', label: 'Campaigns' },
  people: { pk: 'person_id', label: 'People' },
  registrations: { pk: 'registration_id', label: 'Registrations' },
  registration_history: { pk: 'history_id', label: 'Registration History' },
  checkins: { pk: 'event_id', label: 'Check-ins' },
  interactions: { pk: 'interaction_id', label: 'Interest and Engagement' },
};

export function tableColumns(db: Db, table: string): Array<{ name: string; type: string; pk: boolean }> {
  if (!EDITABLE_TABLES[table] && !['event', 'team', 'tasks', 'decisions', 'bets', 'change_log', 'import_log', 'dq_duplicates', 'field_guide', 'source_readme', 'campaign_mgmt'].includes(table)) throw new Error(`Unknown table "${table}".`);
  return db.all(`PRAGMA table_info(${table})`).map((c: any) => ({ name: c.name, type: String(c.type || 'TEXT').toUpperCase(), pk: c.pk > 0 }));
}

export function updateSourceCell(db: Db, table: string, pkValue: string | number, column: string, value: string | number | null, actor: Actor = 'user'): void {
  const spec = EDITABLE_TABLES[table];
  if (!spec) throw new Error(`Table "${table}" is not editable.`);
  const cols = tableColumns(db, table);
  const col = cols.find((c) => c.name === column);
  if (!col) throw new Error(`Unknown column "${column}".`);
  if (col.pk) throw new Error('Stable IDs cannot be edited.');
  let v: string | number | null = value === '' ? null : value;
  if (v != null && col.type.includes('INT')) {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new Error(`${column} must be a number.`);
    v = Math.round(n);
  }
  const before = db.scalar(`SELECT ${column} FROM ${table} WHERE ${spec.pk} = ?`, [pkValue]);
  if (before === v) return;
  db.transaction(() => {
    db.run(`UPDATE ${table} SET ${column} = ? WHERE ${spec.pk} = ?`, [v, pkValue]);
    log(db, actor, 'source_row', `${table}:${pkValue}`, 'update', { column, from: before, to: v });
  });
}

export function deleteSourceRow(db: Db, table: string, pkValue: string | number, actor: Actor = 'user'): void {
  const spec = EDITABLE_TABLES[table];
  if (!spec) throw new Error(`Table "${table}" is not editable.`);
  db.transaction(() => {
    db.run(`DELETE FROM ${table} WHERE ${spec.pk} = ?`, [pkValue]);
    log(db, actor, 'source_row', `${table}:${pkValue}`, 'delete', {});
  });
}

export function insertSourceRow(db: Db, table: string, values: Record<string, string | number | null>, actor: Actor = 'user'): void {
  const spec = EDITABLE_TABLES[table];
  if (!spec) throw new Error(`Table "${table}" is not editable.`);
  const cols = tableColumns(db, table);
  const names: string[] = [];
  const vals: any[] = [];
  for (const c of cols) {
    if (!(c.name in values)) continue;
    let v: any = values[c.name];
    if (v === '') v = null;
    if (v != null && c.type.includes('INT')) {
      const n = Number(v);
      if (!Number.isFinite(n)) throw new Error(`${c.name} must be a number.`);
      v = Math.round(n);
    }
    names.push(c.name);
    vals.push(v);
  }
  const pkVal = values[spec.pk];
  if (spec.pk !== 'target_id' && (pkVal == null || pkVal === '')) throw new Error(`${spec.pk} is required.`);
  if (pkVal != null && pkVal !== '' && db.get(`SELECT 1 FROM ${table} WHERE ${spec.pk} = ?`, [pkVal])) throw new Error(`${spec.pk} "${pkVal}" already exists. Stable IDs must be unique.`);
  db.transaction(() => {
    db.run(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, vals);
    log(db, actor, 'source_row', `${table}:${pkVal ?? db.lastInsertId()}`, 'create', values);
  });
}

export interface ChangeLogEntry {
  id: number;
  at: string;
  actor: string;
  entity: string;
  entity_id: string;
  action: string;
  detail: string;
}
export function listChangeLog(db: Db, limit = 200): ChangeLogEntry[] {
  return db.all<ChangeLogEntry>('SELECT * FROM change_log ORDER BY id DESC LIMIT ?', [limit]);
}
