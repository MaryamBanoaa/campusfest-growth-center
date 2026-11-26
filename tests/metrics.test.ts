/**
 * Ground-truth tests. Every expected value below was computed INDEPENDENTLY of this codebase:
 * the original workbook was loaded with Python/openpyxl into SQLite and queried with hand-written SQL
 * (de-duplicating exact repeated IDs, taking the latest status version at each cutoff, external people only,
 * admitted + verified check-ins only). If the engine and that independent calculation disagree, these fail.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/data/db';
import type { ImportReport } from '../src/data/ingest';
import { getCampaignFunnel, getDailySeries, getFunnel, getGateStats, getKpis, getBacklog, getEngagementSignals, getNurtureStats } from '../src/data/metrics';
import { originalDb } from './helpers';

let db: Db;
let report: ImportReport;
beforeAll(async () => {
  ({ db, report } = await originalDb());
});

describe('import + de-duplication', () => {
  it('drops exact repeated stable IDs and nothing else', () => {
    const t = Object.fromEntries(report.tables.map((r) => [r.table, r]));
    expect([t.campaign_daily.rowsRead, t.campaign_daily.rowsKept, t.campaign_daily.exactDuplicates]).toEqual([483, 481, 2]);
    expect([t.registration_history.rowsRead, t.registration_history.rowsKept, t.registration_history.exactDuplicates]).toEqual([5911, 5907, 4]);
    expect([t.checkins.rowsRead, t.checkins.rowsKept, t.checkins.exactDuplicates]).toEqual([3390, 3370, 20]);
    expect([t.people.rowsKept, t.interactions.rowsKept, t.registrations.rowsKept, t.campaigns.rowsKept, t.targets.rowsKept]).toEqual([3685, 11650, 2840, 7, 2]);
    expect(report.tables.every((r) => r.conflictingDuplicates === 0 && r.rowsSkipped === 0)).toBe(true);
    expect(report.duplicates.map((d) => d.id)).toContain('AD-C01-0228');
    expect(report.duplicates.map((d) => d.id)).toContain('AD-C03-0213');
  });
  it('builds the team dictionary from stable owner ids', () => {
    const team = db.all('SELECT owner_id, owner_name FROM team ORDER BY owner_id');
    expect(team).toEqual([
      { owner_id: 'T03', owner_name: 'Meera Iyer' },
      { owner_id: 'T04', owner_name: 'Arjun Verma' },
      { owner_id: 'T05', owner_name: 'Nisha Rao' },
      { owner_id: 'T06', owner_name: 'Dev Malhotra' },
    ]);
  });
});

describe('headline KPIs at the end of the history window (2025-04-20)', () => {
  it('matches the independent calculation', () => {
    const k = getKpis(db, '2025-04-20');
    expect(k.identified_external_people).toBe(3625);
    expect(k.identified_via_campaigns).toBe(3500);
    expect(k.external_registrations).toBe(2800);
    expect(k.confirmed_registrations).toBe(2500);
    expect(k.cancelled_registrations).toBe(183);
    expect(k.waitlisted_registrations).toBe(88);
    expect(k.pending_interested_registrations).toBe(29);
    expect(k.verified_external_visitors).toBe(2050);
    expect(k.registered_visitors).toBe(1925);
    expect(k.walk_in_visitors).toBe(125);
    expect(k.marketing_spend_inr).toBe(274000);
    expect(k.marketing_budget_inr).toBe(300000);
    expect([k.identified_external_people_goal, k.registration_goal, k.unique_external_visitors_goal]).toEqual([3600, 3200, 2200]);
    expect(k.target_version).toBe('Attendee revised plan');
    expect(k.show_rate).toBeCloseTo(0.6875, 6);
    expect(k.confirmed_show_rate).toBeCloseTo(0.77, 6);
    expect(k.plan_implied_show_rate).toBeCloseTo(0.6875, 6);
    expect(k.blended_cost_per_visitor_inr).toBeCloseTo(274000 / 2050, 6);
    expect(k.phase).toBe('post_event');
  });
});

describe('point-in-time snapshots never leak later outcomes', () => {
  // as_of | identified | regs | confirmed | interested | waitlisted | cancelled | visitors | spend | target version
  const cases: Array<[string, number, number, number, number, number, number, number, number, string]> = [
    ['2025-02-15', 1055, 587, 426, 115, 16, 30, 0, 73475, 'Attendee launch plan'],
    ['2025-03-14', 2329, 1506, 1255, 97, 48, 106, 0, 189575, 'Attendee launch plan'],
    ['2025-03-15', 2393, 1562, 1279, 128, 48, 107, 0, 189575, 'Attendee revised plan'],
    ['2025-04-11', 3500, 2800, 2500, 29, 88, 183, 0, 276500, 'Attendee revised plan'],
    ['2025-04-12', 3580, 2800, 2500, 29, 88, 183, 1430, 276500, 'Attendee revised plan'],
    ['2025-04-13', 3625, 2800, 2500, 29, 88, 183, 2050, 276500, 'Attendee revised plan'],
  ];
  it.each(cases)('as of %s', (asOf, identified, regs, confirmed, interested, waitlisted, cancelled, visitors, spend, tv) => {
    const k = getKpis(db, asOf);
    expect([
      k.identified_external_people,
      k.external_registrations,
      k.confirmed_registrations,
      k.pending_interested_registrations,
      k.waitlisted_registrations,
      k.cancelled_registrations,
      k.verified_external_visitors,
      k.marketing_spend_inr,
      k.target_version,
    ]).toEqual([identified, regs, confirmed, interested, waitlisted, cancelled, visitors, spend, tv]);
  });
  it('uses the launch-plan budget and goals before the revision takes effect', () => {
    const before = getKpis(db, '2025-03-14');
    expect([before.marketing_budget_inr, before.registration_goal, before.unique_external_visitors_goal]).toEqual([240000, 2800, 1800]);
    expect(before.show_rate).toBeNull(); // attendance is not observable before gates open
    const after = getKpis(db, '2025-03-15');
    expect([after.marketing_budget_inr, after.registration_goal, after.unique_external_visitors_goal]).toEqual([300000, 3200, 2200]);
  });
  it('restores the session as-of date after a temporary snapshot', () => {
    db.setAsOf('2025-04-20');
    getKpis(db, '2025-02-15');
    expect(db.getAsOf()).toBe('2025-04-20');
  });
});

describe('campaign funnel', () => {
  it('final per-campaign funnel matches the independent calculation', () => {
    const rows = getCampaignFunnel(db, '2025-04-20');
    const pick = rows.map((r) => [r.campaign_id, r.spend_inr, r.impressions, r.clicks, r.landing_sessions, r.anonymous_form_starts, r.identified_people, r.identified_form_starters, r.registrations, r.confirmed, r.cancelled, r.waitlisted, r.pending_interested, r.verified_attendees]);
    expect(pick).toEqual([
      ['C01', 42000, 136929, 4862, 3685, 968, 600, 550, 520, 480, 23, 13, 4, 390],
      ['C02', 93000, 325693, 6867, 5282, 1145, 960, 780, 680, 580, 60, 30, 10, 340],
      ['C03', 59000, 209666, 5274, 4066, 720, 490, 420, 350, 290, 36, 18, 6, 175],
      ['C04', 31000, 150205, 6736, 5246, 841, 500, 470, 450, 420, 18, 9, 3, 385],
      ['C05', 19000, 72438, 3453, 2575, 679, 410, 380, 350, 320, 18, 9, 3, 275],
      ['C06', 14000, 68402, 2404, 1893, 714, 290, 265, 250, 225, 17, 6, 2, 195],
      ['C07', 16000, 65682, 2474, 1898, 481, 250, 210, 200, 185, 11, 3, 1, 165],
    ]);
    const paid = rows.find((r) => r.campaign_id === 'C02')!;
    expect(paid.show_rate).toBeCloseTo(0.5, 6);
    expect(paid.cost_per_verified_attendee_inr).toBeCloseTo(93000 / 340, 6);
    const college = rows.find((r) => r.campaign_id === 'C04')!;
    expect(college.show_rate).toBeCloseTo(385 / 450, 6);
    expect(college.cost_per_verified_attendee_inr).toBeCloseTo(31000 / 385, 6);
  });
  it('mid-campaign per-campaign snapshot (2025-03-14) matches the independent calculation', () => {
    const rows = getCampaignFunnel(db, '2025-03-14');
    expect(rows.map((r) => [r.campaign_id, r.spend_inr, r.landing_sessions, r.identified_people, r.registrations, r.confirmed, r.cancelled])).toEqual([
      ['C01', 30100, 2357, 426, 312, 271, 16],
      ['C02', 67200, 4169, 785, 541, 447, 53],
      ['C03', 42700, 2156, 298, 174, 133, 15],
      ['C04', 17325, 2525, 247, 127, 96, 3],
      ['C05', 13650, 1097, 207, 94, 84, 5],
      ['C06', 9800, 1231, 215, 166, 145, 11],
      ['C07', 8800, 940, 151, 92, 79, 3],
    ]);
    expect(rows.every((r) => r.show_rate === null && r.cost_per_verified_attendee_inr === null)).toBe(true);
  });
  it('overall funnel totals', () => {
    const f = getFunnel(db, '2025-04-20');
    expect(f.anonymous.map((s) => s.value)).toEqual([1029015, 32070, 24645, 5548]);
    expect(f.people.map((s) => s.value)).toEqual([3500, 3075, 2800, 2500, 1925]);
    expect(f.walkIns).toBe(125);
  });
});

describe('gate, backlog and engagement diagnostics', () => {
  it('gate statistics', () => {
    const g = getGateStats(db, '2025-04-20');
    expect(g.denied_only_people).toBe(30);
    expect(g.pending_only_people).toBe(30);
    expect(g.denied_then_admitted_people).toBe(20);
    expect(g.non_external_admitted_people).toBe(40);
    expect(g.both_days_visitors).toBe(725);
    expect(g.manual_only_visitors).toBe(165);
    expect(g.by_day.map((d) => [d.day, d.verified_external_visitors])).toEqual([
      ['2025-04-12', 1430],
      ['2025-04-13', 1345],
    ]);
  });
  it('waitlist and unconfirmed backlog', () => {
    const b = getBacklog(db, '2025-04-20');
    expect([b.waitlisted, b.pending_interested, b.form_abandoners]).toEqual([88, 29, 275]);
    expect(b.oldest_waitlisted_since).toBe('2025-01-31 14:00:00');
  });
  it('engagement signals vs attendance', () => {
    const s = Object.fromEntries(getEngagementSignals(db, '2025-04-20').map((x) => [x.signal, x]));
    expect(s.brochure_download.with_signal_registrations).toBe(1499);
    expect(s.brochure_download.with_signal_show_rate).toBeCloseTo(1120 / 1499, 6);
    expect(s.brochure_download.without_signal_show_rate).toBeCloseTo(805 / 1301, 6);
    expect(s.event_question_submitted.with_signal_show_rate).toBeCloseTo(150 / 189, 6);
    expect(s.nurture_email_opened.with_signal_show_rate).toBeCloseTo(321 / 466, 6);
  });
  it('nurture email statistics by campaign', () => {
    const n = Object.fromEntries(getNurtureStats(db, '2025-04-20').map((x) => [x.campaign_id, x]));
    expect([n.C02.emailed_people, n.C02.opened_people, n.C02.clicked_people, n.C02.opted_out_people]).toEqual([450, 324, 127, 117]);
    expect([n.C01.emailed_people, n.C01.opened_people, n.C01.clicked_people, n.C01.opted_out_people]).toEqual([210, 146, 63, 18]);
  });
});

describe('daily series is consistent with the as-of views on every single day', () => {
  it('cumulative series equals the snapshot KPIs', () => {
    const series = getDailySeries(db);
    for (const date of ['2025-01-20', '2025-02-15', '2025-03-14', '2025-03-15', '2025-04-01', '2025-04-11', '2025-04-12', '2025-04-13', '2025-04-20']) {
      const p = series.find((s) => s.date === date)!;
      const k = getKpis(db, date);
      expect([date, p.cumIdentified, p.cumRegistrations, p.confirmed, p.cancelled, p.waitlisted, p.interested, p.cumVisitors, p.cumSpend]).toEqual([
        date,
        k.identified_external_people,
        k.external_registrations,
        k.confirmed_registrations,
        k.cancelled_registrations,
        k.waitlisted_registrations,
        k.pending_interested_registrations,
        k.verified_external_visitors,
        k.marketing_spend_inr,
      ]);
    }
  });
});

describe('read-only SQL guard', () => {
  it('runs SELECTs with a temporary as-of date', () => {
    const r = db.queryReadOnly('SELECT external_registrations FROM asof_kpis', { asOf: '2025-03-14' });
    expect(r.rows[0][0]).toBe(1506);
    expect(db.getAsOf()).toBe('2025-04-20');
  });
  it('rejects writes, multiple statements and non-SELECT statements', () => {
    expect(() => db.queryReadOnly('DELETE FROM people')).toThrow();
    expect(() => db.queryReadOnly('SELECT 1; DELETE FROM people')).toThrow();
    expect(() => db.queryReadOnly("WITH x AS (SELECT 1) INSERT INTO settings VALUES ('a','b')")).toThrow();
    expect(() => db.queryReadOnly('PRAGMA query_only = OFF')).toThrow();
    expect(Number(db.scalar('SELECT COUNT(*) FROM people'))).toBe(3685);
  });
  it('truncates large results but reports the true row count', () => {
    const r = db.queryReadOnly('SELECT person_id FROM people', { maxRows: 50 });
    expect([r.rows.length, r.totalRows, r.truncated]).toEqual([50, 3685, true]);
  });
});

describe('pre-event intent proxy', () => {
  it('programme-download rate among registrants (independent calc: C02 25.6%, C04 79.8%)', () => {
    const rows = Object.fromEntries(getCampaignFunnel(db, '2025-04-20').map((r) => [r.campaign_id, r]));
    expect(rows.C02.registrants_with_programme_download).toBe(174);
    expect(rows.C04.registrants_with_programme_download).toBe(359);
    expect(rows.C01.registrants_with_programme_download).toBe(299);
    expect(rows.C02.programme_download_rate).toBeCloseTo(174 / 680, 6);
  });
});
