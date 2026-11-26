/**
 * Tool definitions the copilot can call. They are deliberately few and each one is a thin wrapper
 * over the same engine functions the dashboard uses, so an answer in chat can never disagree with a number on screen.
 * This module has no database dependency: the server imports it to declare tools, the browser executes them.
 */
import type { ToolSpec } from './types';

const AS_OF = {
  type: 'string',
  description: 'Snapshot date YYYY-MM-DD, meaning the END of that day in Asia/Kolkata. Omit to use the dashboard\'s current as-of date. Must lie inside the covered history window.',
};

export const TOOL_SPECS: ToolSpec[] = [
  {
    name: 'get_kpi_snapshot',
    description:
      'Headline numbers at a snapshot date: identified external people, external registrations and their statuses, verified external visitors (registered + walk-ins), spend, the goals and budget of the target version in force, attainment, show rate, unit costs, and the run-rate projection. Call this first for any "how are we doing" question. Call it twice with two dates to compare points in time.',
    parameters: { type: 'object', properties: { as_of_date: AS_OF }, additionalProperties: false },
  },
  {
    name: 'get_campaign_performance',
    description:
      'Per-campaign funnel at a snapshot date: spend, anonymous event counts (impressions, clicks, sessions, form starts), distinct external people at each stage (identified, registered, confirmed, cancelled, waitlisted, verified attendees), stage conversion rates, show rate, cost per registration / confirmed / verified attendee, share of spend vs share of outcome, efficiency index and programme-download rate (intent proxy), plus the pooled portfolio benchmark. Use for any comparison between campaigns or to diagnose one campaign.',
    parameters: {
      type: 'object',
      properties: { as_of_date: AS_OF, campaign_id: { type: 'string', description: 'Optional campaign id such as C02 to return only that campaign (the portfolio benchmark is always included).' } },
      additionalProperties: false,
    },
  },
  {
    name: 'get_recommendations',
    description:
      'The decision engine\'s scale / change / hold / stop verdict for every campaign at a snapshot date, with the rule that fired, the reasons, the bottleneck stage, suggested actions and the thresholds in force. These are the same verdicts shown on the Decisions page. Use them as a starting point and check them against the numbers; say so when you disagree.',
    parameters: { type: 'object', properties: { as_of_date: AS_OF }, additionalProperties: false },
  },
  {
    name: 'get_findings',
    description:
      'Diagnostic findings at a snapshot date (pace, leaks such as waitlist backlog and unconfirmed registrations, low-intent or low-show campaigns, budget pacing, momentum, gate failures, opt-outs), each with evidence and whether it is measured or an estimate; plus the gap bridge (where the missing attendees are), gate statistics, and how engagement signals (programme download, questions, nurture email opens and clicks, opt-outs) relate to attendance among registrants. Use for "what is going wrong", "where are we losing people", "what should we fix first", and "did the emails / downloads work".',
    parameters: { type: 'object', properties: { as_of_date: AS_OF }, additionalProperties: false },
  },
  {
    name: 'compare_periods',
    description:
      'Compare registrations, landing sessions, session-to-registration rate and spend per campaign between two consecutive periods, and split the change in registrations into a traffic effect and a conversion effect. Use for "what changed", "why did registrations drop / rise", week-on-week questions.',
    parameters: {
      type: 'object',
      properties: {
        end_date: { type: 'string', description: 'Last day of the current period, YYYY-MM-DD. Omit to use the dashboard as-of date.' },
        window_days: { type: 'integer', description: 'Length of each period in days (default 7).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'run_sql',
    description:
      'Run ONE read-only SQLite SELECT (or WITH ... SELECT) against the workspace database and get the rows back. Use this for anything the other tools do not cover: custom cuts, date ranges, cohorts, counts by any field, and ALL arithmetic you want to be exact. asof_* views respect the snapshot date; base tables contain every record. Returns at most 100 rows, so aggregate in SQL rather than fetching raw rows.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A single SELECT statement in SQLite dialect. No semicolon-separated statements, no writes.' },
        as_of_date: AS_OF,
        purpose: { type: 'string', description: 'One short sentence on what this query is for (shown to the user as evidence).' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'simulate_budget_shift',
    description:
      'What-if: move an amount of budget from one campaign to another and estimate the outcome lost and gained, using each campaign\'s average cost per outcome to date (verified attendees after gates open, confirmed registrations before). Returns a linear case and a conservative case with a diminishing-returns factor, and the assumptions. It is an estimate, never a measured effect.',
    parameters: {
      type: 'object',
      properties: {
        from_campaign_id: { type: 'string' },
        to_campaign_id: { type: 'string' },
        amount_inr: { type: 'number' },
        diminishing_returns_factor: { type: 'number', description: 'Between 0 and 1. Default 0.7. Share of the average-cost gain assumed to survive when the receiving channel is pushed harder.' },
        as_of_date: AS_OF,
      },
      required: ['from_campaign_id', 'to_campaign_id', 'amount_inr'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_plan',
    description:
      'The next-edition growth model (CampusFest Bengaluru 2027): channel drivers, registrations, show rates and costs measured from the workspace data, attendees, budget, cost per attendee, capacity check, and the five strategic bets with their scale / change / stop thresholds. Optionally apply a budget cap to see what gets cut first. Plan volumes are assumptions; conversion and cost rates are measured.',
    parameters: {
      type: 'object',
      properties: {
        scenario: { type: 'string', enum: ['base', 'stretch', 'custom'], description: 'Default base. "custom" is the scenario the user has edited on the Plan page.' },
        budget_cap_inr: { type: 'number', description: 'Optional hard cap on the growth budget for a what-if.' },
        include_bets: { type: 'boolean', description: 'Include the five bets and their thresholds (default true).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'list_tasks',
    description: 'Tasks in the execution tracker with owner, due date, status, priority, linked campaign or bet, origin and evidence. Also returns the team list and counts of open and overdue tasks. Call before proposing new tasks so you do not duplicate one that exists.',
    parameters: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['todo', 'in_progress', 'blocked', 'done'] },
        owner_id: { type: 'string' },
        campaign_id: { type: 'string' },
        overdue_only: { type: 'boolean' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_data_quality',
    description:
      'How the source data was loaded and cleaned: rows read and kept per table, exact duplicate IDs dropped, people by type, vendor credits, orphan checks, whether the dataset is the original or an import, and how many manual edits have been made in the tool (with the most recent changes). Use for questions about duplicates, exclusions, data reliability or "has the data been changed".',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'propose_actions',
    description:
      'Propose changes for the user to approve: create or update tasks, change a campaign\'s status, or log a decision. NOTHING is written by this call. The user sees a confirmation card for each action and approves, edits or dismisses it. Call this once per turn with every action you want to propose. Each new task needs a specific title, an owner_id from the team list, a due_date, and evidence that quotes the numbers behind it. After calling, tell the user what you proposed and that it is waiting for their confirmation; never say it has been created.',
    parameters: {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          description: 'One to six actions.',
          items: {
            type: 'object',
            properties: {
              type: { type: 'string', enum: ['create_task', 'update_task', 'set_campaign_status', 'log_decision'] },
              title: { type: 'string', description: 'create_task: imperative, specific, under 110 characters.' },
              description: { type: 'string', description: 'create_task: what done looks like.' },
              owner_id: { type: 'string', description: 'Owner id such as T03 (create_task / update_task).' },
              due_date: { type: 'string', description: 'YYYY-MM-DD, a real-world date on or after today (create_task / update_task).' },
              priority: { type: 'string', enum: ['high', 'medium', 'low'] },
              campaign_id: { type: 'string', description: 'Campaign id such as C02 when the action concerns one campaign.' },
              bet_id: { type: 'string', description: 'Bet id B1-B5 when the task belongs to a strategic bet.' },
              evidence: { type: 'string', description: 'The data behind the action: metric, value, snapshot date. Required for create_task and log_decision.' },
              expected_impact: { type: 'string', description: 'Quantified where the data allows; say "estimate" when it rests on an assumption.' },
              task_id: { type: 'integer', description: 'update_task: the task to change.' },
              status: { type: 'string', description: 'update_task: todo | in_progress | blocked | done. set_campaign_status: planned | active | paused | stopped | completed.' },
              decision: { type: 'string', enum: ['scale', 'change', 'hold', 'stop'], description: 'log_decision: the decision.' },
              rationale: { type: 'string', description: 'log_decision / set_campaign_status: one sentence on why.' },
            },
            required: ['type'],
          },
        },
      },
      required: ['actions'],
      additionalProperties: false,
    },
  },
];

export const TOOL_LABELS: Record<string, string> = {
  get_kpi_snapshot: 'Reading headline KPIs',
  get_campaign_performance: 'Reading campaign performance',
  get_recommendations: 'Checking scale / change / stop verdicts',
  get_findings: 'Running diagnostics',
  compare_periods: 'Comparing periods',
  run_sql: 'Querying the database',
  simulate_budget_shift: 'Simulating a budget shift',
  get_plan: 'Reading the 2027 plan',
  list_tasks: 'Reading the task list',
  get_data_quality: 'Checking data quality',
  propose_actions: 'Drafting actions for your approval',
};
