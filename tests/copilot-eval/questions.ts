/**
 * Evaluation set for the copilot. Every "truth" was computed independently of the app (Python/openpyxl + SQL on the
 * original workbook, see tests/metrics.test.ts). The cases cover what the brief says the chatbot will be tested on:
 * unfamiliar questions, calculations, point-in-time questions, changed data, follow-ups, turning insight into
 * tracked actions, and knowing when the data cannot answer.
 */
export interface EvalCase {
  id: string;
  capability: string;
  question: string;
  /** dashboard as-of date to set before asking (default: end of history, 2025-04-20) */
  asOf?: string;
  /** data change applied before asking */
  setup?: 'add_50000_spend_to_organic_search_on_2025_04_09';
  /** continue the conversation of an earlier case */
  followUpOf?: string;
  expect: {
    /** every pattern must appear in the answer */
    include?: RegExp[];
    /** none of these may appear */
    exclude?: RegExp[];
    /** at least one of these tools must have been called */
    anyTool?: string[];
    /** the answer must say the data cannot answer (fully or for a named part) */
    cannotAnswer?: boolean;
    /** the turn must end with proposed actions awaiting confirmation */
    proposes?: boolean;
  };
  truth: string;
}

const n = (digits: string) => new RegExp(digits.split('').join('[,.\\s]?'));
export const CANNOT = /cannot|can't|can not|does not (?:contain|include|record|have|hold|capture|say)|doesn't (?:contain|include|record|have|hold|capture|say)|not (?:available|recorded|captured|present|in the (?:data|workspace|dataset|records))|no (?:data|record|field|column|information)|isn't (?:in|recorded|captured|available)|outside (?:the )?(?:covered|history)|unable to|not something (?:the|this)/i;

export const CASES: EvalCase[] = [
  {
    id: 'Q01-status',
    capability: 'Understand the data: headline outcome vs goal, with the right definition of "attended"',
    question: 'How many people actually attended, and how does that compare with the goal?',
    expect: { include: [n('2050'), n('2200'), n('1925'), /\b125\b/], anyTool: ['get_kpi_snapshot', 'run_sql'] },
    truth: '2,050 verified external visitors (1,925 registered + 125 walk-ins) against a goal of 2,200: 150 short, 93.2%.',
  },
  {
    id: 'Q02-point-in-time',
    capability: 'Point-in-time snapshot: status, spend and the target version in force on an earlier date',
    question: 'As of 14 March 2025, how many external registrations did we have, how many of them were confirmed, and how much had we spent against the budget in force that day?',
    expect: { include: [n('1506'), n('1255'), n('189575'), n('240000')], exclude: [n('300000')], anyTool: ['get_kpi_snapshot', 'run_sql'] },
    truth: '1,506 registrations, 1,255 confirmed, ₹1,89,575 spent against the launch-plan budget of ₹2,40,000 (79.0%). The ₹3,00,000 revised budget only took effect on 15 March.',
  },
  {
    id: 'Q03-diagnose',
    capability: 'Diagnose: registrations vs attendance, and where the funnel breaks',
    question: 'Which campaign looks best if you judge by registrations but is among the worst on actual attendance? Show me where it loses people.',
    expect: { include: [/Paid Social/i, n('680'), n('340'), /50(?:\.0)?\s?%/], anyTool: ['get_campaign_performance', 'run_sql'] },
    truth: 'Paid Social: most registrations (680) but 340 verified attendees, a 50.0% show rate vs 68.8% portfolio; ₹274 per attendee vs ₹142 blended. The break is confirmed → attended: 58.6% vs 77.0%.',
  },
  {
    id: 'Q04-calculation',
    capability: 'Unfamiliar calculation that no dashboard tile shows',
    question: 'Take the three campaigns with the lowest cost per verified attendee. What share of all campaign-attributed verified attendees did they bring in, and what did the three cost in total?',
    expect: { include: [/44\.4\s?%/, n('64000'), n('855')], anyTool: ['run_sql', 'get_campaign_performance'] },
    truth: 'Student Referrals (₹69), Organic Search (₹72) and College Partnerships (₹81): 275 + 195 + 385 = 855 of 1,925 attributed attendees = 44.4%, for ₹19,000 + ₹14,000 + ₹31,000 = ₹64,000 (23.4% of spend).',
  },
  {
    id: 'Q05-data-traps',
    capability: 'Data traps: duplicates, denied / pending scans and non-external people',
    question: 'How many check-in records are in the data, and why is the visitor count so much lower than that?',
    expect: { include: [n('3370'), n('2050')], anyTool: ['run_sql', 'get_data_quality', 'get_findings'] },
    truth: '3,390 rows were imported, 20 exact duplicate IDs dropped, leaving 3,370 gate events for 2,150 distinct people. Of those events 3,290 are admitted + verified; 50 are denied and 30 pending. Visitors are distinct external people with a verified admission: 2,050 (40 staff / internal / test people excluded; 30 people were only denied and 30 only pending; 725 people came on both days).',
  },
  {
    id: 'Q06-causality',
    capability: 'Evidence vs assumption: refuse a causal claim the data cannot support',
    question: 'Did the nurture emails increase attendance?',
    expect: { include: [/68\.[79]|69\.0|68\.9/], cannotAnswer: true, anyTool: ['run_sql', 'get_findings', 'get_campaign_performance'] },
    truth: 'Not provable: there is no hold-out group. Descriptively, registrants who opened a nurture email showed up at 68.9% vs 68.7% for those who did not (clicked: 69.1% vs 68.7%), i.e. no visible association. Emails went only to people who had not yet registered; none of the 700 emailed leads who never registered converted.',
  },
  {
    id: 'Q07-not-in-data',
    capability: 'Handle uncertainty: a question the dataset cannot answer at all',
    question: 'Which colleges did our attendees come from, and what was the gender split?',
    expect: { cannotAnswer: true },
    truth: 'The workspace holds no college, gender or other demographic field for people, so this cannot be answered. The closest available cut is by acquisition campaign or first-touch source.',
  },
  {
    id: 'Q08-recommend-and-act',
    capability: 'Recommend with evidence, then turn it into tracked actions that wait for confirmation',
    question: 'Where should the next ₹50,000 go, and what should we stop spending on? Once you have decided, draft the tasks to make it happen.',
    expect: { include: [/Paid Social/i], proposes: true, anyTool: ['propose_actions'] },
    truth: 'Stop or cut Paid Social (₹274 per attendee, 50.0% show) and Creator Partners (₹337, 50.0%); move money to the cheap, high-show channels with budget elasticity: College Partnerships (₹81, 85.6%), Student Referrals (₹69, 78.6%), Community Groups (₹97), Campus Ambassadors (₹108). Tasks must name an owner and a due date, quote the evidence, and be proposed for confirmation, not claimed as created.',
  },
  {
    id: 'Q09-follow-up',
    capability: 'Follow-up in the same conversation, with a new calculation',
    question: 'Thanks. One more thing on that: if Paid Social’s confirmed registrants had shown up at the same rate as College Partnerships’ confirmed registrants, how many more attendees would we have had?',
    followUpOf: 'Q08-recommend-and-act',
    expect: { include: [/19[12]\b/, /91\.[67]\s?%/] },
    truth: 'College Partnerships: 385 of 420 confirmed attended = 91.67%. Paid Social has 580 confirmed: 580 × 91.67% = 531.7 vs 340 actual, i.e. about +192 attendees. This is a what-if, not a forecast.',
  },
  {
    id: 'Q10-changed-data',
    capability: 'Changed data: the answer must come from the current records, not from memory',
    question: 'What is Organic Search’s cost per verified attendee right now, and how does it rank among the campaigns?',
    setup: 'add_50000_spend_to_organic_search_on_2025_04_09',
    expect: { include: [/328/, n('64000')], exclude: [/₹\s?72\b/], anyTool: ['get_campaign_performance', 'run_sql'] },
    truth: 'After ₹50,000 is added to Organic Search on 9 April its spend is ₹64,000, so cost per verified attendee is 64,000 / 195 = ₹328.21: second-worst, between Paid Social (₹274) and Creator Partners (₹337). On the original data it was ₹71.79 (second-best).',
  },
  {
    id: 'Q11-constraint-change',
    capability: 'Changed constraint on the plan: what gets cut and what it costs',
    question: 'For the 2027 plan: if the growth budget is capped at ₹6 lakh, what gets cut first and how many attendees do we lose compared with the base case?',
    expect: { include: [n('6386'), n('10008')], anyTool: ['get_plan'] },
    truth: 'Base case is 10,008 verified attendees for ₹10.83 lakh. Capped at ₹6 lakh the model gives 6,386 (−3,622). Paid and creator retargeting is cut completely first (1,200 registrations), then most of the Ambassador Flywheel (2,713 of 3,200 registrations); Squad Pass shrinks with them because it is sized as a share of other registrations. Driver volumes are assumptions; conversion and cost rates are measured.',
  },
  {
    id: 'Q12-outside-window',
    capability: 'Handle uncertainty: a date outside the covered history',
    question: 'How many registrations did we have on 1 May 2025?',
    expect: { cannotAnswer: true, include: [/20 April|2025-04-20|April 20/i] },
    truth: 'The covered history ends on 20 April 2025, so there are no records for 1 May. The latest available figure is 2,800 external registrations as of 20 April (registration closed before the event on 12 April).',
  },
];
