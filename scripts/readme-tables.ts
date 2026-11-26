// Prints the README's calculation tables as Markdown, straight from slides/facts.json (engine output).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const F = JSON.parse(readFileSync(fileURLToPath(new URL('../slides/facts.json', import.meta.url)), 'utf8'));
const int = (n: number) => Math.round(n).toLocaleString('en-IN');
const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
const inr = (n: number, d = 0) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: d, minimumFractionDigits: d })}`;
const K = F.final.kpis;

console.log('### T1 2025 campaigns\n');
console.log('| Campaign | Spend | Registrations | Confirmed | Verified attendees | Show rate | ₹ per registration | ₹ per verified attendee | Share of spend | Share of attendees | Programme-download rate |');
console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const c of F.final.campaigns) console.log(`| ${c.name} (${c.id}) | ${inr(c.spend)} | ${int(c.regs)} | ${int(c.confirmed)} | ${int(c.att)} | ${pct(c.show)} | ${inr(c.cpr, 2)} | ${inr(c.cpa, 2)} | ${pct(c.share_spend)} | ${pct(c.share_att)} | ${pct(c.dl)} |`);
const tot = (k: string) => F.final.campaigns.reduce((s: number, c: any) => s + c[k], 0);
console.log(`| **Campaign total** | **${inr(tot('spend'))}** | **${int(tot('regs'))}** | **${int(tot('confirmed'))}** | **${int(tot('att'))}** | **${pct(tot('att') / tot('regs'))}** | **${inr(tot('spend') / tot('regs'), 2)}** | **${inr(tot('spend') / tot('att'), 2)}** | 100% | 100% | |`);

for (const kind of ['base', 'stretch']) {
  const p = F.plan[kind];
  console.log(`\n### T2 plan ${kind}\n`);
  console.log('| Channel | Driver | Registrations | Show rate (2025, measured) | Attendees | ₹ per registration (2025 × 1.10) | Cost | ₹ per attendee |');
  console.log('|---|---|---:|---:|---:|---:|---:|---:|');
  for (const r of p.rows) console.log(`| ${r.name} | ${r.driver} | ${int(r.regs)} | ${pct(r.show)} | ${int(r.att)} | ${inr(r.cpr, 2)} | ${inr(Math.round(r.cost))} | ${inr(r.cpa, 0)} |`);
  console.log(`| **At channel show rates** | | **${int(p.registrations)}** | **${pct(p.mix, 2)}** | **${int(p.registered_attendees - p.recovered)}** | | **${inr(Math.round(p.variable))}** | |`);
  console.log(`| Show-Up Engine: leak recovery ${p.leak_pp.toFixed(2)} pp${p.reminder_pp ? ` + reminder lift ${p.reminder_pp} pp` : ''} | | | +${(p.leak_pp + p.reminder_pp).toFixed(2)} pp | +${int(p.recovered)} | | ${inr(p.fixed)} (fixed) | |`);
  console.log(`| Walk-ins at ${pct(F.measured.walk_in_rate, 2)} of registered attendees | | | | +${int(p.walk_ins)} | | | |`);
  console.log(`| **Verified attendees** | | **${int(p.registrations)}** | **${pct(p.show, 2)}** | **${int(p.attendees)}** | | **${inr(Math.round(p.cost))}** | **${inr(p.cpa, 2)}** |`);
  console.log(`\nfunnel: reach ${int(p.reach)} -> identified ${int(p.identified)} -> registered ${int(p.registrations)} -> confirmed ${int(p.confirmed)} -> attended ${int(p.registered_attendees)} -> with walk-ins ${int(p.attendees)}; multiple ${p.multiple.toFixed(2)}; share ${pct(p.share, 2)}`);
  console.log(`capacity: day1 ${int(p.capacity.day1_visitors)} footfall ${int(p.capacity.footfall_day_visits)} peak-hour ${int(p.capacity.peak_hour_admissions)} lanes ${p.capacity.lanes_needed} peak-concurrent ${int(p.capacity.peak_concurrent)}`);
}
console.log('\n### T3 bets\n');
console.log('| # | Bet | Incremental attendees (base) | (stretch) | Cash | Person-weeks | Cost-equivalent (₹ lakh) | Confidence | Score (base) | Score (stretch) |');
console.log('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|');
F.bets.forEach((b: any, i: number) => console.log(`| ${i + 1} | ${b.name} | +${int(b.base)} | +${int(b.stretch)} | ${inr(b.budget)} | ${b.pw} | ${((b.budget + b.pw * 15000) / 100000).toFixed(2)} | ${pct(b.conf, 0)} | ${int(b.score)} | ${int(b.score_stretch)} |`));
console.log('\n### T4 sensitivity\n');
console.log('| Downside | Base-case attendees | Change |');
console.log('|---|---:|---:|');
for (const s of F.sensitivity) console.log(`| ${s.label} | ${int(s.attendees)} | ${int(s.delta)} |`);
console.log(`| All five at once | ${int(F.floor)} | ${int(F.floor - F.plan.base.attendees)} |`);
console.log('\n### T5 backtest\n');
console.log('| Projection made on | Projected registrations | Final registrations | Error | Projected visitors (registered only) | Final registered attendees |');
console.log('|---|---:|---:|---:|---:|---:|');
for (const b of F.backtest) console.log(`| ${b.date} | ${int(b.projected_registrations)} | ${int(K.external_registrations)} | ${(((b.projected_registrations - K.external_registrations) / K.external_registrations) * 100).toFixed(1)}% | ${int(b.projected_visitors)} | ${int(K.registered_visitors)} |`);
console.log('\nmeasured:', JSON.stringify({ ...F.measured, channels: undefined }));
console.log('mar14:', JSON.stringify({ regs: F.mar14.kpis.external_registrations, conf: F.mar14.kpis.confirmed_registrations, spend: F.mar14.kpis.marketing_spend_inr, cpc: F.mar14.kpis.cost_per_confirmed_inr, dl: F.mar14.portfolio_dl }));
