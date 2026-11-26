// Prints the growth model (base + stretch) straight from the engine, so slide / README numbers are never typed by hand.
import { originalDb } from '../tests/helpers';
import { BETS, CITY, PERSON_WEEK_COST_INR, betContributions, betScore, computePlan, defaultScenario, measure } from '../src/data/plan';

const { db } = await originalDb();
const m = measure(db);
const f = (n: number, d = 0) => n.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d });
console.log('MEASURED 2025', JSON.stringify({ ...m, channels: undefined }, null, 1));
for (const [id, c] of Object.entries(m.channels)) console.log(`  ${id.padEnd(13)} regs=${c.registrations} att=${c.attendees} spend=${c.spend} show=${((c.show_rate ?? 0) * 100).toFixed(2)}% cpr=${c.cost_per_registration?.toFixed(2)} cpa=${c.cost_per_attendee?.toFixed(2)}`);
const out: Record<string, any> = { measured: m };
for (const kind of ['base', 'stretch'] as const) {
  const r = computePlan(defaultScenario(kind), m);
  out[kind] = r;
  console.log(`\n=== ${kind.toUpperCase()} ===`);
  for (const row of r.rows)
    console.log(`  ${row.name.padEnd(48)} ${row.driver.padEnd(52)} regs=${f(row.registrations).padStart(6)} show=${(row.show_rate * 100).toFixed(1)}% att=${f(row.attendees_at_channel_rate).padStart(6)} cpr=₹${row.cost_per_registration.toFixed(1)} cost=₹${f(row.cost)} cpa=₹${row.cost_per_attendee?.toFixed(0)}`);
  console.log(`  registrations ${f(r.registrations)} | mix show ${(r.show_rate_channel_mix * 100).toFixed(2)}% + leak recovery ${r.leak_recovery_pp.toFixed(2)}pp = ${(r.show_rate_final * 100).toFixed(2)}%`);
  console.log(`  registered attendees ${f(r.registered_attendees)} + walk-ins ${f(r.walk_ins)} (${(r.walk_in_rate * 100).toFixed(2)}%) = ${f(r.attendees)} verified attendees  (${r.multiple_of_2025?.toFixed(2)}x 2025, ${(r.share_of_city_students * 100).toFixed(2)}% of ~${f(CITY.estimatedStudents)} students)`);
  console.log(`  cost variable ₹${f(r.variable_cost)} + fixed ₹${f(r.fixed_cost)} = ₹${f(r.total_cost)} → ₹${r.cost_per_attendee?.toFixed(0)} per verified attendee`);
  console.log(`  reach gross ${f(r.reach_gross)} unique est ${f(r.reach_unique_est)}`);
  console.log(`  capacity: day1 ${f(r.capacity.day1_visitors)} footfall ${f(r.capacity.footfall_day_visits)} peak-hour ${f(r.capacity.peak_hour_admissions)} lanes ${r.capacity.lanes_needed} peak concurrent ${f(r.capacity.peak_concurrent)} venue ok ${r.capacity.venue_ok}`);
}
console.log('\n=== BETS ===');
const contrib = betContributions(out.base, out.stretch, m);
for (const b of BETS) {
  const c = contrib.find((x) => x.bet_id === b.bet_id)!;
  console.log(`  ${b.bet_id} ${b.name.padEnd(22)} base +${f(c.base)} (total ${f(c.base_total)}) stretch +${f(c.stretch)} | ₹${f(b.budget_inr)} + ${b.person_weeks}pw (₹${f(b.person_weeks * PERSON_WEEK_COST_INR)}) conf ${b.confidence} → score ${betScore(c.base, b.confidence, b.budget_inr, b.person_weeks).toFixed(0)} | stretch score ${betScore(c.stretch, b.confidence, b.budget_inr, b.person_weeks).toFixed(0)}`);
}
const other = (res: any) => ['community', 'organic'].reduce((s, id) => s + (res.rows.find((r: any) => r.id === id).attendees_at_channel_rate - m.channels[id].attendees), 0);
console.log(`  always-on (community + organic) base +${f(other(out.base))} stretch +${f(other(out.stretch))}; walk-ins base +${f(out.base.walk_ins - (m.total_visitors - m.total_registered_attendees))} stretch +${f(out.stretch.walk_ins - (m.total_visitors - m.total_registered_attendees))}`);
console.log('\n=== BUDGET CAP TEST (base, cap ₹6L) ===');
const capped = computePlan({ ...defaultScenario('base'), budgetCapInr: 600000 }, m);
for (const row of capped.rows) console.log(`  ${row.name.padEnd(48)} regs=${f(row.registrations).padStart(6)} cut=${f(row.cut_by_budget)}`);
console.log(`  attendees ${f(capped.attendees)} cost ₹${f(capped.total_cost)} cpa ₹${capped.cost_per_attendee?.toFixed(0)} | ${capped.notes.join(' ')}`);
