/**
 * App-owned starter content: the five strategic bets and the opening task list for the next edition.
 * These are plan items written by the growth lead, not source data, and are clearly marked source = 'seed'.
 * Source data always comes from the original workbook.
 */
import type { Db } from './db';
import { nowIst } from './ingest';
import { addDays } from './metrics';
import { BETS, betContributions, computePlan, defaultScenario, measure } from './plan';
import { todayIso } from './format';

export function seedBets(db: Db): void {
  const m = measure(db);
  const base = computePlan(defaultScenario('base'), m);
  const stretch = computePlan(defaultScenario('stretch'), m);
  const contrib = betContributions(base, stretch, m);
  db.transaction(() => {
    db.run('DELETE FROM bets');
    BETS.forEach((b, i) => {
      const c = contrib.find((x) => x.bet_id === b.bet_id);
      db.run(
        `INSERT INTO bets (bet_id, sort_order, name, thesis, stance, linked_campaign_ids, incremental_attendees, budget_inr, person_weeks, confidence,
           timeline, test_design, kpis, critical_variable, biggest_risk, early_signal, scale_rule, change_rule, stop_rule, action_if_changes, owner_id, status, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          b.bet_id,
          i + 1,
          b.name,
          b.thesis,
          b.stance,
          b.linked_campaign_ids.join(','),
          Math.round(c?.base ?? 0),
          b.budget_inr,
          b.person_weeks,
          b.confidence,
          b.timeline,
          b.test_design,
          b.kpis,
          b.critical_variable,
          b.biggest_risk,
          b.early_signal,
          b.scale_rule,
          b.change_rule,
          b.stop_rule,
          b.action_if_changes,
          db.get('SELECT 1 FROM team WHERE owner_id = ?', [b.owner_id]) ? b.owner_id : null,
          i < 3 ? 'in_progress' : 'planned',
          nowIst(),
        ],
      );
    });
  });
}

interface SeedTask {
  title: string;
  description: string;
  bet_id: string | null;
  campaign_id: string | null;
  owner_id: string;
  due_in: number;
  status: 'todo' | 'in_progress' | 'blocked' | 'done';
  priority: 'high' | 'medium' | 'low';
  evidence: string;
  expected_impact: string | null;
}

const TASKS: SeedTask[] = [
  {
    title: 'Audit the 2025 funnel: de-duplicate imports and lock metric definitions',
    description: 'Agree one definition for identified, registered, confirmed and verified attendee before any 2027 target is set.',
    bet_id: null,
    campaign_id: null,
    owner_id: 'T06',
    due_in: -3,
    status: 'done',
    priority: 'high',
    evidence: '26 exact duplicate source rows removed (2 daily, 4 status history, 20 check-ins); 40 non-external admitted people excluded.',
    expected_impact: null,
  },
  {
    title: 'Build the waitlist auto-clear job with a 3-day SLA alert',
    description: 'Every waitlisted registration is either confirmed or released within 72 hours; alert the owner when one ages past the SLA.',
    bet_id: 'B3',
    campaign_id: null,
    owner_id: 'T06',
    due_in: 5,
    status: 'in_progress',
    priority: 'high',
    evidence: '2025: 88 registrations were still waitlisted on event day (oldest since 31 Jan) and 29 never moved past "interested".',
    expected_impact: '≈ +90 verified attendees at 2025 volume, with no acquisition cost',
  },
  {
    title: 'Sign 10 pilot colleges for College Cup before 13 Dec',
    description: 'Half receive the club-captain kit and leaderboard, half a poster-only partnership. Track registrations per college at day 14.',
    bet_id: 'B1',
    campaign_id: 'C04',
    owner_id: 'T03',
    due_in: 12,
    status: 'in_progress',
    priority: 'high',
    evidence: '2025 College Partnerships: 450 registrations, 385 verified attendees (85.6% show rate), ₹81 per attendee.',
    expected_impact: 'Validates 60 registrations per college before 50 more are signed',
  },
  {
    title: 'Ship the Squad Pass invite on the confirmation page as a 50/50 A/B',
    description: 'Treatment sees "invite 3, unlock the fast lane together"; control sees a plain share link. Read k at day 14.',
    bet_id: 'B2',
    campaign_id: 'C05',
    owner_id: 'T06',
    due_in: 14,
    status: 'todo',
    priority: 'high',
    evidence: '2025 Student Referrals: ₹69 per verified attendee (lowest of any campaign) but only 350 of 2,800 registrations (k = 0.14).',
    expected_impact: 'k from 0.14 to 0.20 adds about 1,250 verified attendees in the base plan',
  },
  {
    title: 'Recruit ambassador cohort 1 (30 people, 10 campuses) with pay-per-check-in rewards',
    description: 'Split the cohort: half rewarded per registration (2025 model), half per verified check-in. Compare intent of their registrants.',
    bet_id: 'B4',
    campaign_id: 'C01',
    owner_id: 'T03',
    due_in: 9,
    status: 'todo',
    priority: 'medium',
    evidence: '2025 Campus Ambassadors: 520 registrations, 390 verified attendees (75.0% show rate), ₹108 per attendee.',
    expected_impact: null,
  },
  {
    title: 'Restrict paid social to retargeting and build the form-abandoner audience',
    description: 'Stop cold prospecting. Target the identified people who started the form and never registered; report cost per confirmed registration weekly.',
    bet_id: 'B5',
    campaign_id: 'C02',
    owner_id: 'T04',
    due_in: 6,
    status: 'todo',
    priority: 'high',
    evidence: '2025 Paid Social: ₹93,000 for 340 verified attendees (₹274 each, 50.0% show rate) vs ₹142 blended. 275 identified form-abandoners.',
    expected_impact: 'Frees roughly ₹90k for channels at ≤ ₹110 per attendee',
  },
  {
    title: 'Renegotiate creator deals to pay per verified attendee code',
    description: 'No flat fees. Each creator gets a unique code; payout is per verified check-in on that code.',
    bet_id: 'B5',
    campaign_id: 'C03',
    owner_id: 'T05',
    due_in: 10,
    status: 'todo',
    priority: 'medium',
    evidence: '2025 Creator Partners: ₹59,000 for 175 verified attendees (₹337 each, 50.0% show rate).',
    expected_impact: null,
  },
  {
    title: 'Draft the WhatsApp RSVP + reminder sequence and submit templates for approval',
    description: 'Confirmation with QR pass, T-7 RSVP ("are you coming, which day, who with?"), T-3 line-up nudge, T-1 route + gate time. Keep a 10% hold-out.',
    bet_id: 'B3',
    campaign_id: null,
    owner_id: 'T05',
    due_in: 16,
    status: 'todo',
    priority: 'medium',
    evidence: '2025: confirmed → attended was 77.0%; the supplied nurture emails showed no attendance lift (68.9% vs 68.7%).',
    expected_impact: 'Creates the pre-event RSVP signal the 2025 data lacks',
  },
  {
    title: 'Book the venue and file crowd and sound permissions',
    description: 'Outdoor amplified sound must end by 10 pm. Confirm the permitted capacity in writing before the stretch target is announced.',
    bet_id: null,
    campaign_id: null,
    owner_id: 'T06',
    due_in: 21,
    status: 'blocked',
    priority: 'high',
    evidence: 'Stretch plan implies roughly 10,500 visitors on day 1 and a peak hour of about 3,000 gate admissions.',
    expected_impact: null,
  },
  {
    title: 'Design the gate plan: scan lanes, resolution desk, hourly pending-scan sweep',
    description: 'Size lanes for the stretch peak hour and staff a desk that resolves denied and pending scans on the spot.',
    bet_id: 'B3',
    campaign_id: null,
    owner_id: 'T06',
    due_in: 35,
    status: 'todo',
    priority: 'medium',
    evidence: '2025: 30 people were denied and never admitted, 30 scans stayed pending; the busiest hour took 400 admissions.',
    expected_impact: '≈ +60 verified attendees at 2025 volume',
  },
];

export function seedTasks(db: Db): void {
  const today = todayIso();
  const now = nowIst();
  const hasOwner = (id: string) => !!db.get('SELECT 1 FROM team WHERE owner_id = ?', [id]);
  const hasCampaign = (id: string | null) => !!id && !!db.get('SELECT 1 FROM campaigns WHERE campaign_id = ?', [id]);
  db.transaction(() => {
    for (const t of TASKS) {
      db.run(
        `INSERT INTO tasks (title, description, campaign_id, bet_id, owner_id, due_date, status, priority, source, evidence, expected_impact, created_at, updated_at, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'seed', ?, ?, ?, ?, ?)`,
        [t.title, t.description, hasCampaign(t.campaign_id) ? t.campaign_id : null, t.bet_id, hasOwner(t.owner_id) ? t.owner_id : null, addDays(today, t.due_in), t.status, t.priority, t.evidence, t.expected_impact, now, now, t.status === 'done' ? now : null],
      );
    }
  });
}

export function seedAppData(db: Db): void {
  if (Number(db.scalar('SELECT COUNT(*) FROM bets') ?? 0) === 0) seedBets(db);
  if (Number(db.scalar('SELECT COUNT(*) FROM tasks') ?? 0) === 0) seedTasks(db);
}
