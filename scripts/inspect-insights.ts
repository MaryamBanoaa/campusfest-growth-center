import { originalDb } from '../tests/helpers';
import { getRecommendations, getInsights, getProjection, getGapBridge, getProjectionBacktest, simulateReallocation } from '../src/data/insights';

const { db } = await originalDb();
for (const d of process.argv.slice(2).length ? process.argv.slice(2) : ['2025-03-14', '2025-04-20']) {
  console.log(`\n================ AS OF ${d} ================`);
  const rec = getRecommendations(db, d);
  for (const r of rec.items) console.log(`${r.verdict.toUpperCase().padEnd(6)} ${r.campaign_name.padEnd(22)} eff=${r.efficiency_index?.toFixed(2)} | ${r.headline}\n         ${r.reasons.join('\n         ')}`);
  console.log('\n-- insights');
  for (const i of getInsights(db, d)) console.log(`[${i.severity}] ${i.title}`);
  const p = getProjection(db, d);
  console.log('\n-- projection', JSON.stringify({ regs: p.projected_registrations, visitors: p.projected_visitors, spend: p.projected_spend_inr, rate14: p.reg_rate_14d.toFixed(2), daysLeft: p.days_left_to_register, need: p.required_daily_registrations?.toFixed(1) }));
  const g = getGapBridge(db, d);
  console.log('-- gap', g.goal, g.actual, g.gap, g.items.map((i) => `${i.key}:${i.people}→${i.est_attendees.toFixed(0)}`).join(' | '), 'recoverable', g.recoverable_total.toFixed(0));
}
console.log('\n-- backtest');
for (const b of getProjectionBacktest(db)) console.log(b.date, 'proj regs', b.projected_registrations, 'proj visitors', b.projected_visitors, '| actual', b.actual_registrations, b.actual_visitors);
console.log('\n-- realloc', JSON.stringify(simulateReallocation(db, { from: 'C02', to: 'C04', amount: 30000, asOf: '2025-04-20' }), null, 1).slice(0, 700));
