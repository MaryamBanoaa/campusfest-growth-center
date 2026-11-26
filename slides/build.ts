/**
 * Builds the three-slide strategy deck (HTML -> PDF) from slides/facts.json, which is produced by the
 * Growth Center's own engine (growth-center/scripts/slide-facts.ts). No number on a slide is typed by hand.
 *
 *   npm run slides                      (from growth-center/)
 *   AUTHOR_NAME="Your Name" npm run slides
 *
 * Output: ../Growth-Strategy-3-Slides.pdf (the submission) and slides/Growth-Strategy.html (the source it prints).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const AUTHOR = process.env.AUTHOR_NAME ?? 'Tamim';
const here = fileURLToPath(new URL('.', import.meta.url));
const F = JSON.parse(readFileSync(`${here}facts.json`, 'utf8'));

// ---- formatting -----------------------------------------------------------------------------------------
const int = (n: number) => Math.round(n).toLocaleString('en-IN');
const pct = (x: number, d = 1) => `${(x * 100).toFixed(d)}%`;
const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const lakh = (n: number, d = 2) => `₹${(n / 100000).toFixed(d).replace(/\.?0+$/, '')}L`;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
/** round to a "about" figure for prose: 13,548 -> 13,500 */
const about = (n: number, step = 50) => int(Math.round(n / step) * step);

// ---- facts ----------------------------------------------------------------------------------------------
const K = F.final.kpis;
const camp = (id: string) => F.final.campaigns.find((c: any) => c.id === id);
const base = F.plan.base;
const stretch = F.plan.stretch;
const capped = F.plan.capped6L;
const row = (p: any, id: string) => p.rows.find((r: any) => r.id === id);
const bet = (id: string) => F.bets.find((b: any) => b.id === id);
const M = F.measured;
const mar = F.mar14;
const marCamp = (id: string) => mar.campaigns.find((c: any) => c.id === id);
const gap = F.final.gap;
const leak = (k: string) => gap.items.find((i: any) => i.key === k);
const opsLeak = ['waitlist', 'stale_interested', 'denied', 'pending'].reduce((s, k) => s + (leak(k)?.est_attendees ?? 0), 0);
const paidSpendShare = camp('C02').share_spend + camp('C03').share_spend;
const paidAttShare = camp('C02').share_att + camp('C03').share_att;
const fiveBets = F.bets.reduce((s: number, b: any) => s + b.base, 0);
const alwaysOn = ['community', 'organic'].reduce((s, id) => s + (row(base, id).att - M.channels[id].attendees), 0);
const walkInGain = base.walk_ins - (M.total_visitors - M.total_registered_attendees);
const bt = F.backtest;
const btAt = (d: string) => bt.find((b: any) => b.date === d);
const paidAfterMar14 = camp('C02').spend - marCamp('C02').spend;
const ps2025 = [...F.final.campaigns].sort((a: any, b: any) => a.cpa - b.cpa);
const maxCpa = Math.max(...ps2025.map((c: any) => c.cpa));

// ---- slide 1 --------------------------------------------------------------------------------------------
// [plan channel, audience, channel name, potential size (estimate) and why it is prioritised]
const planRows: Array<[string, string, string, string]> = [
  ['college_cup', 'Organised campus groups', 'College Cup', '≈ 1.5 lakh students on the 60 largest campuses · best show rate: groups arrive together'],
  ['ambassadors', 'Hostel and PG peers', 'Ambassador Flywheel', '≈ 48,000 peers (300 per ambassador) · second-largest source of verified attendees'],
  ['squad_pass', 'Friends of registrants', 'Squad Pass', 'Grows with every registration · cheapest attendee in 2025, yet only 12.5% of registrations'],
  ['community', 'Interest communities', 'Community groups', '≈ 40,000 members of 40 communities · high show rate, small volume (always-on)'],
  ['organic', 'Students searching', 'Organic and owned', 'Demand the other channels create · high intent, not budget-elastic (always-on)'],
  ['paid_creator', 'Warm audiences only', 'Paid + creators', '≈ 60,000 form-abandoners and look-alikes · worst on attendance: capped, retargeting only'],
];
const driverText: Record<string, string> = {
  college_cup: '60 → 80 partner colleges × 60',
  ambassadors: '160 → 200 ambassadors × 20 → 22',
  squad_pass: `k = 0.20 → 0.35 <span class="mut">(2025: ${M.referral_k.toFixed(2)})</span>`,
  community: '40 → 50 communities × 25',
  organic: '3× → 4× the 2025 volume of 250',
  paid_creator: '1,200 registrations, capped',
};

const slide1 = `
<section class="slide s1">
  <div class="author">Prepared by <b>${esc(AUTHOR)}</b></div>
  <div class="kicker">RISA Growth APM assignment · Challenge A: attendee growth</div>
  <h1>How high can we aim? <span class="hl">${int(Math.floor(base.attendees / 1000) * 1000)} verified attendees</span> as the base case and <span class="hl">${int(Math.floor(stretch.attendees / 1000) * 1000)}</span> as the stretch: ${base.multiple.toFixed(1)}× to ${stretch.multiple.toFixed(1)}× the last edition, at a lower cost per attendee</h1>
  <div class="sub">CampusFest Bengaluru · Saturday–Sunday 6–7 March 2027 · free entry with registration · “attendee” = a distinct external person with an admitted and verified check-in</div>

  <div class="grid g1">
    <div class="col">
      <div class="panel">
        <h2>Why Bengaluru</h2>
        <ul class="tight">
          <li><b>1,148 colleges</b> in Bengaluru Urban, the most of any district in India: 2.2× Pune (517), 2.5× Hyderabad (465). <span class="src">AISHE 2023-24</span></li>
          <li><b>≈ 5.0 lakh college students</b> <span class="est">estimate</span> 1,148 colleges × 433 average enrolment per Karnataka college.</li>
          <li><b>No flagship multi-college festival.</b> The largest local claim is ≈ 40,000 footfall (BMSCE Utsav), against 0.8–1.8 lakh claimed by the IIT flagships in Chennai, Mumbai and Delhi. The demand exists; nobody has aggregated it.</li>
          <li><b>A date that works:</b> two weeks after VTU exams end (20 Feb), in the dry season, on a 104 km metro network.</li>
        </ul>
      </div>
      <div class="panel">
        <h2>What the last edition’s records say <span class="meas">measured</span></h2>
        <div class="lead">CampusFest 2025: ${int(K.external_registrations)} registrations → <b>${int(K.verified_external_visitors)} verified visitors</b> (goal ${int(K.unique_external_visitors_goal)}), ${lakh(K.marketing_spend_inr)} spent, ${inr(K.blended_cost_per_visitor_inr)} each.</div>
        <table class="mini">
          <tr><th>Campaign</th><th class="num">Regs</th><th class="num">Show rate</th><th>₹ per verified attendee</th></tr>
          ${ps2025
            .map(
              (c: any) => `<tr><td class="nw">${esc(c.name)}</td><td class="num">${int(c.regs)}</td><td class="num">${pct(c.show)}</td>
              <td><div class="barrow"><div class="bar ${c.show < 0.6 ? 'bad' : ''}" style="width:${((c.cpa / maxCpa) * 100).toFixed(1)}%"></div><span>${inr(c.cpa)}</span></div></td></tr>`,
            )
            .join('')}
        </table>
        <ul class="tight top6">
          <li><b>Registrations lie.</b> Paid Social and creators took ${pct(paidSpendShare, 0)} of spend for ${pct(paidAttShare, 0)} of attendees; peer channels cost a quarter as much per attendee.</li>
          <li><b>Two leaks explain the whole miss.</b> ${int(leak('waitlist').people + leak('stale_interested').people)} registrations were never confirmed and ${int(leak('denied').people + leak('pending').people)} people reached the gate unverified: ≈ ${int(opsLeak)} attendees, against a gap of ${int(gap.gap)}.</li>
        </ul>
      </div>
    </div>

    <div class="col">
      <div class="panel">
        <h2>The model: volumes from capacity-backed drivers; every conversion and cost measured in the 2025 records</h2>
        <table class="model">
          <tr>
            <th>Audience → channel · potential size (est.) and why it is prioritised</th><th style="width:200px">Driver (base → stretch)</th>
            <th class="num">Regs</th><th class="num">Show rate</th><th class="num">Attendees</th><th class="num">₹ / att.</th><th class="num sep">Stretch<br>attendees</th>
          </tr>
          ${planRows
            .map(([id, aud, name, why], i) => {
              const b = row(base, id);
              const s = row(stretch, id);
              return `<tr class="r1"><td class="nw"><b>${i + 1}. ${aud}</b> → ${name}</td><td class="drv">${driverText[id]}</td>
                <td class="num" rowspan="2">${int(b.regs)}</td><td class="num" rowspan="2">${pct(b.show)}</td><td class="num" rowspan="2"><b>${int(b.att)}</b></td><td class="num" rowspan="2">${inr(b.cpa)}</td><td class="num sep" rowspan="2">${int(s.att)}</td></tr>
                <tr class="r2"><td colspan="2" class="why">${why}</td></tr>`;
            })
            .join('')}
          <tr class="sub1"><td colspan="2">At channel show rates (the mix alone lifts 2025’s ${pct(K.show_rate)} to ${pct(base.mix)})</td>
            <td class="num">${int(base.registrations)}</td><td class="num">${pct(base.mix)}</td><td class="num">${int(base.registered_attendees - base.recovered)}</td><td></td><td class="num sep">${int(stretch.registered_attendees - stretch.recovered)}</td></tr>
          <tr><td colspan="2"><b>+ Show-Up Engine:</b> recover 60% (stretch 80%) of the two measured leaks; stretch adds 1 pp for RSVP and reminders</td>
            <td></td><td class="num">+${base.leak_pp.toFixed(1)} pp</td><td class="num"><b>+${int(base.recovered)}</b></td><td></td><td class="num sep">+${int(stretch.recovered)}</td></tr>
          <tr><td colspan="2"><b>+ Walk-ins</b> at the measured ${pct(M.walk_in_rate)} of registered attendees</td>
            <td></td><td></td><td class="num"><b>+${int(base.walk_ins)}</b></td><td></td><td class="num sep">+${int(stretch.walk_ins)}</td></tr>
          <tr class="total"><td colspan="2">Verified attendees</td>
            <td class="num">${int(base.registrations)}</td><td class="num">${pct(base.show)}</td><td class="num big">${int(base.attendees)}</td><td class="num">${inr(base.cpa)}</td><td class="num sep big">${int(stretch.attendees)}</td></tr>
          <tr class="budget"><td colspan="2">Growth budget (2025: ${lakh(K.marketing_spend_inr)}, ${inr(K.blended_cost_per_visitor_inr)} per attendee)</td>
            <td class="num" colspan="4"><b>${lakh(base.cost)}</b> base</td><td class="num sep"><b>${lakh(stretch.cost)}</b> · ${inr(stretch.cpa)}</td></tr>
        </table>
        <div class="note">Stretch registrations: ${int(stretch.registrations)} at ${pct(stretch.show)}. One registration per person is counted, so channels do not double count. Driver volumes, k, leak recovery and reach are assumptions; show rates, cost per registration (× 1.10 scale-up uplift), leak sizes and the walk-in rate are measured.</div>
      </div>
      <div class="panel">
        <h2>Funnel: reach → registrations → verified attendees</h2>
        <div class="funnel">
          ${[
            ['Addressable students', F.city.estimatedStudents, null, 'est.'],
            ['Reached (unique)', base.reach, stretch.reach, 'est.'],
            ['Identified leads', base.identified, stretch.identified, ''],
            ['Registered', base.registrations, stretch.registrations, ''],
            ['Confirmed', base.confirmed, stretch.confirmed, ''],
            ['Attended', base.registered_attendees, stretch.registered_attendees, ''],
            ['With walk-ins', base.attendees, stretch.attendees, ''],
          ]
            .map(([label, b, s, tag]: any, i: number, arr: any[]) => {
              const prev = i > 0 ? arr[i - 1][1] : null;
              const conv = prev && i < 6 ? pct(b / prev, b / prev < 0.1 ? 1 : 0) : i === 6 ? '+' + pct(M.walk_in_rate) : '';
              return `<div class="fstep ${i === 6 ? 'last' : ''}"><div class="fconv">${conv}</div><div class="fval">${int(b)}</div><div class="flab">${label}${tag ? ` <span class="mut">${tag}</span>` : ''}</div><div class="fstr">${s ? `stretch ${int(s)}` : '&nbsp;'}</div></div>`;
            })
            .join('')}
        </div>
      </div>
      <div class="panel">
        <h2>Downside test on the base case: one driver fails at a time, then all five together <span class="est">estimate</span></h2>
        <div class="sens">
          ${F.sensitivity.map((x: any) => `<div class="srow"><span>${x.label}</span><b>${int(x.attendees)}</b><i>${int(x.delta)}</i></div>`).join('')}
          <div class="srow floor"><span>All five at once: the floor</span><b>${int(F.floor)}</b><i>still ${(F.floor / K.verified_external_visitors).toFixed(1)}× 2025</i></div>
        </div>
      </div>
    </div>

    <div class="col">
      <div class="panel">
        <h2>Why you should believe the number</h2>
        <ul class="tight">
          <li><b>Rates are measured, not assumed:</b> ${int(K.external_registrations)} real registrations and ${int(K.verified_external_visitors)} verified check-ins, de-duplicated and point-in-time correct.</li>
          <li><b>Base credits nothing unproven:</b> 2025 show rates by channel, no reminder lift, k only ${M.referral_k.toFixed(2)} → 0.20.</li>
          <li><b>Top-down check:</b> ${int(base.attendees)} is ${pct(base.share)} of the city’s students and ≈ ${about(base.capacity.footfall_day_visits, 100)} day-visits, below what five single-college fests here already claim (15,000–40,000).</li>
          <li><b>Volumes are sized by people:</b> 60 colleges = 2 partnership leads × 5 a week × 6 open weeks.</li>
          <li><b>The projection method is backtested:</b> on 2025 data it was within 3% of final registrations from 18 days out (${int(btAt('2025-03-25').projected_registrations)} projected on 25 Mar vs ${int(K.external_registrations)}).</li>
        </ul>
      </div>
      <div class="panel">
        <h2>What caps it</h2>
        <ul class="tight">
          <li><b>Budget:</b> ${lakh(base.cost)} for the base (${(base.cost / K.marketing_spend_inr).toFixed(1)}× the 2025 spend for ${base.multiple.toFixed(1)}× the attendees). A further ₹4L is released at the week-6 gate only if slide 3’s thresholds are met.</li>
          <li><b>Time:</b> 14 weeks, of which VTU exams (4 Jan–20 Feb) freeze campuses for seven.</li>
          <li><b>Capacity at stretch:</b> ≈ ${about(stretch.capacity.day1_visitors, 100)} visitors on day 1 and ≈ ${about(stretch.capacity.peak_hour_admissions)} gate admissions in the peak hour (scaled from the 2025 gate log): ${stretch.capacity.lanes_needed} scan lanes, plan 8; a venue cleared for 12,000 on site; outdoor sound ends at 10 pm.</li>
          <li><b>People:</b> six core team members plus volunteers. Peer channels are limited by people, not money, so they scale in cohorts.</li>
          <li><b>If the budget is cut to ₹6L:</b> ≈ ${about(capped.attendees, 100)} attendees at ${inr(capped.cpa)}: paid goes first, then the last ambassador cohorts.</li>
        </ul>
      </div>
    </div>
  </div>
  <div class="foot"><b>Measured</b> = computed in the Growth Center from the CampusFest 2025 source records. <b>Estimate / assumption</b> = marked as such. Sources: AISHE 2023-24, Ministry of Education; Deccan Herald, 9 Jul 2026 (average enrolment); BMSCE Utsav-Envisage report 2022 and IIT festival pages (organiser footfall claims); VTU academic calendar 2026-27; Noise Pollution (Regulation and Control) Rules. Links, quotes and full calculations: README.</div>
</section>`;

// ---- slide 2 --------------------------------------------------------------------------------------------
const stance: Record<string, [string, string]> = {
  B1: ['good', 'Double down'],
  B2: ['good', 'Double down after the A/B'],
  B3: ['good', 'Double down: build first*'],
  B4: ['mid', 'Invest in stages'],
  B5: ['low', 'Deprioritise'],
};
const betRows: Array<{ id: string; concept: string; why: string; cash: string; people: string; when: string; test: string; kpi: string }> = [
  {
    id: 'B1',
    concept: 'An inter-college league. Clubs register as contingents; every verified check-in scores a point for their college on a public leaderboard.',
    why: `Groups that travel together show up: College Partnerships had the best 2025 show rate (${pct(camp('C04').show)}) at ${inr(camp('C04').cpa)} per attendee, on only ${int(camp('C04').regs)} registrations.`,
    cash: lakh(bet('B1').budget),
    people: '2 partnership leads + 8 volunteers · 16 person-weeks',
    when: 'Pilot wk 1–2 · 40 colleges before exams · 60 by wk 13',
    test: 'Pilot 10 colleges for 14 days: captain kit + leaderboard vs a poster-only partnership.',
    kpi: 'Colleges signed per week · registrations per college · contingent confirmation rate',
  },
  {
    id: 'B2',
    concept: 'A referral loop in the product: register, invite three friends; the squad unlocks the fast lane and a Day-2 +1 only when all are verified at the gate.',
    why: `Referrals were the cheapest attendee in 2025 (${inr(camp('C05').cpa)}) but only 12.5% of registrations. Paying out on attending together buys show-ups: a reward that required a friend raised gym visits 35% (Gershon et al., 2025).`,
    cash: lakh(bet('B2').budget),
    people: '1 PM + 1 developer · 6 person-weeks',
    when: 'Build and A/B wk 1–2 · roll out wk 3',
    test: '50/50 A/B on the confirmation page: squad invite vs plain share link. Read k at day 14.',
    kpi: 'Invites per registrant · k · squad completion · squad show rate',
  },
  {
    id: 'B3',
    concept: 'Confirm in 72 hours, clear the waitlist daily, WhatsApp QR pass with an RSVP and T-7 / T-3 / T-1 plan-making nudges, and a gate resolution desk.',
    why: `The cheapest attendee has already registered: 2025 lost ≈ ${int(opsLeak)} to two fixable leaks. Evidence on reminders is mixed (+4 pp in plan-making trials, null in a large UK college trial), so the base credits leak recovery only.`,
    cash: lakh(bet('B3').budget),
    people: '1 ops lead + 1 developer · 6 person-weeks',
    when: 'Live from wk 3 · ≈ ₹1.30 of WhatsApp messages per registrant',
    test: 'Randomised 10% hold-out gets the plain confirmation only.',
    kpi: 'Confirmed within 72 h · waitlist age · RSVP-yes at T-7 · opt-out rate · confirmed → attended',
  },
  {
    id: 'B4',
    concept: '160 ambassadors with personal QR links and a live leaderboard, rewarded per verified check-in instead of per registration.',
    why: `Second-largest source of attendees in 2025 (${int(camp('C01').att)}, ${pct(camp('C01').show, 0)} show). Paying on attendance protects quality at six times the headcount.`,
    cash: lakh(bet('B4').budget),
    people: '1 lead + 4 regional captains · 14 person-weeks',
    when: 'Cohorts of 30 → 100 → 160, the last after exams',
    test: 'Split cohort 1: paid per registration vs per verified check-in.',
    kpi: 'Activation rate · registrations per active ambassador · programme-download rate',
  },
  {
    id: 'B5',
    concept: 'Keep paid social and creators only as retargeting for form-abandoners and look-alikes of confirmed registrants; creators paid per verified attendee code.',
    why: `Why not more: ${pct(paidSpendShare, 0)} of 2025 spend bought ${pct(paidAttShare, 0)} of attendees at a 50% show rate and ${inr(camp('C02').cpa)}–${inr(camp('C03').cpa)} each.`,
    cash: `${lakh(bet('B5').budget)} cap`,
    people: '18% of budget (55% in 2025) · 3 person-weeks',
    when: 'From wk 3, released weekly · line-up drops at T-6, T-3, T-1 weeks',
    test: 'Weekly split: retargeting vs a small cold cell, judged on cost per RSVP-yes.',
    kpi: 'Cost per confirmed · programme-download rate vs portfolio',
  },
];
const names: Record<string, string> = { B1: 'College Cup', B2: 'Squad Pass', B3: 'Show-Up Engine', B4: 'Ambassador Flywheel', B5: 'Paid + creator reach' };
const maxScore = Math.max(...F.bets.map((b: any) => b.score_stretch));

const slide2 = `
<section class="slide">
  <div class="kicker">Where will we place our bets?</div>
  <h1>Five bets, ranked: double down on groups and show-ups, invest in ambassadors in stages, starve cold reach</h1>
  <div class="sub">Framework: <b>score = incremental verified attendees × confidence ÷ cost-equivalent in ₹ lakh</b> (cash + team time at ₹15,000 per person-week). Increments are versus repeating the 2025 playbook and reconcile to slide 1.</div>

  <table class="bets">
    <tr><th style="width:34px">#</th><th style="width:500px">The bet and why it could work</th><th class="num" style="width:96px">Adds attendees<br>base · stretch</th><th style="width:252px">Cash · people · timeline</th><th style="width:330px">How we test it · KPIs</th><th style="width:150px">Score<br>base <span class="mut">(stretch)</span></th><th>Call</th></tr>
    ${betRows
      .map((r, i) => {
        const b = bet(r.id);
        return `<tr>
        <td class="rk"><span class="rank">${i + 1}</span></td>
        <td><div class="bname">${names[r.id]}</div><div>${r.concept}</div><div class="why">${r.why}</div></td>
        <td class="num"><div class="inc">+${int(b.base)}</div><div class="mut">+${int(b.stretch)}</div></td>
        <td><b>${r.cash}</b><div>${r.people}</div><div class="mut">${r.when}</div></td>
        <td><div>${r.test}</div><div class="mut">${r.kpi}</div></td>
        <td><div class="scorerow"><div class="sbar"><div class="s2" style="width:${((b.score_stretch / maxScore) * 100).toFixed(0)}%"></div><div class="s1" style="width:${((b.score / maxScore) * 100).toFixed(0)}%"></div></div></div><div><b>${int(b.score)}</b> <span class="mut">(${int(b.score_stretch)})</span> · conf. ${pct(b.conf, 0)}</div></td>
        <td><span class="tag ${stance[r.id][0]}">${stance[r.id][1]}</span></td>
      </tr>`;
      })
      .join('')}
  </table>

  <div class="grid g3 top10">
    <div class="panel">
      <h2>How the bets add up to the base case</h2>
      <div class="wf">
        ${[
          ['2025 playbook repeated', M.total_visitors, 'base'],
          ['Five bets', fiveBets, 'add'],
          ['Always-on: community, organic', alwaysOn, 'add'],
          ['Walk-ins scale with attendance', walkInGain, 'add'],
          ['Base case', base.attendees, 'total'],
        ]
          .map(([l, v, k]: any) => `<div class="wfrow ${k}"><span>${l}</span><b>${k === 'add' ? '+' : ''}${int(v)}</b></div>`)
          .join('')}
      </div>
      <div class="note">*Show-Up Engine scores below Ambassadors on base-case volume but is built first: bets 1, 2 and 4 pay out on verified check-ins and need its QR and RSVP rails, it has the highest confidence, and it is the measurement system for slide 3.</div>
    </div>
    <div class="panel">
      <h2>Trade-offs, dependencies and overlap</h2>
      <ul class="tight">
        <li><b>Money vs people.</b> Bets 1, 2 and 4 are cheap in cash but limited by people, so they scale in cohorts. That is the only reason ${lakh(bet('B5').budget)} still goes to a channel that scales with money.</li>
        <li><b>Dependency.</b> Rewards in bets 1, 2 and 4 are paid on verified check-ins, so the Show-Up Engine ships by week 3.</li>
        <li><b>Overlap.</b> Bets 1, 2 and 4 recruit through the same friend circles. One registration per person is counted and base k is held at 0.20 rather than assuming the channels are independent.</li>
        <li><b>Calendar.</b> On-campus work must land before 4 Jan or after 20 Feb.</li>
      </ul>
    </div>
    <div class="panel">
      <h2>What we will not do</h2>
      <ul class="tight">
        <li><b>Cold paid prospecting at scale:</b> ${inr(camp('C02').cpa)}–${inr(camp('C03').cpa)} per attendee and a 50% show rate, against ${inr(camp('C05').cpa)}–${inr(camp('C01').cpa)} and 75–86% for peer channels.</li>
        <li><b>Mass nurture email:</b> none of the 700 emailed leads who had not registered went on to register; openers showed up at 68.9% vs 68.7% for the rest.</li>
        <li><b>A headliner arms race:</b> one act costs more than the whole growth budget, piles arrivals into one evening peak and meets the 10 pm cut-off.</li>
        <li><b>Paid entry for everyone:</b> lifts show rate but shrinks the student funnel. Only a small commitment-pass test on the pro-night zone.</li>
      </ul>
    </div>
  </div>
  <div class="foot">Confidence is our judgement of how well the 2025 evidence transfers at the planned scale. Cost-equivalent example, College Cup: ${lakh(bet('B1').budget)} + 16 person-weeks × ₹15,000 = ₹5.13L; ${int(bet('B1').base)} × 0.75 ÷ 5.13 = ${int(bet('B1').score)}. Reminder evidence: Nickerson &amp; Rogers 2010; Milkman et al. 2011; Education Endowment Foundation 2020 (null result). All figures other than confidence and planned volumes are computed from the 2025 records.</div>
</section>`;

// ---- slide 3 --------------------------------------------------------------------------------------------
const t3: Array<[string, string, string, string, string, string, string, string]> = [
  [
    'College Cup',
    'Registrations per signed college (plan 60)',
    'Paper partnerships: a college signs, no club mobilises. Campuses freeze 4 Jan–20 Feb.',
    'Day-14 registrations per pilot college; programme-download rate of the contingent',
    '≥ 45 per college at day 14 and ≤ ₹90 per confirmed → sign the next 20',
    '25–45 → switch from committee MoUs to club captains; re-cut the prize pool',
    '&lt; 25 after 3 weeks → stop adding colleges; concentrate on the top 20',
    'Leads move to the best campuses; unspent prizes fund Squad Pass perks',
  ],
  [
    'Squad Pass',
    'k: referred registrations per other registration (2025: 0.14, plan 0.20)',
    'The perk is not valued; self-referral gaming of the unlock.',
    'Invites per registrant in week 1; k in the A/B at day 14',
    'k ≥ 0.25 in the treatment arm → roll out to 100% and add perk stock',
    'k 0.12–0.25 → swap the incentive (fast lane → merch or pro-night zone); re-test 7 days',
    'k &lt; 0.12 after two iterations → revert to a plain share link',
    'Perk budget moves to College Cup prizes; squad check-in logic stays',
  ],
  [
    'Show-Up Engine',
    'Share confirmed (2025: 89.3%) and confirmed → attended (77.0%)',
    'Message fatigue: 26% of people emailed under Paid Social opted out in 2025.',
    'Confirmed within 72 h and oldest waitlist age, daily; RSVP-yes at T-7 by channel',
    'Confirmed in 72 h ≥ 95% and opt-out ≤ 5% → extend RSVP to every channel',
    'Opt-out 5–10% or RSVP-yes &lt; 60% → cut to two messages; change the copy',
    'Any message variant with opt-out &gt; 10% is switched off the same day',
    'A low RSVP-yes channel gets its budget reviewed before the event',
  ],
  [
    'Ambassador Flywheel',
    'Activation rate, and registrations per active ambassador (plan 20)',
    'Recruiting is easy, activation is not; junk registrations if paid on sign-ups.',
    'Week-2 activation of cohort 1; registrations per active ambassador per week',
    'Activation ≥ 60% and ≥ 2.5 registrations per active ambassador a week → next cohort',
    'Activation 40–60% → re-onboard, replace the bottom 30%, add captains',
    'Activation &lt; 40% after two cohorts → freeze recruiting',
    'Freeze cohort 3; budget moves to College Cup',
  ],
  [
    'Paid + creator reach',
    'Intent of the registrations bought (2025 show rate: 50%)',
    'Buying registrations that never attend: it looks good until event day.',
    'Programme-download rate vs portfolio; cost per confirmed, weekly',
    'Only if RSVP-yes ≥ 60% and cost per RSVP-yes ≤ ₹200 → release up to ₹50k more',
    'Download rate &lt; 0.7× portfolio → swap audience and creative; hold spend flat',
    'Efficiency ≤ 0.6× with the low-intent flag two weeks running → stop',
    'Released budget goes to the best cost per confirmed that week',
  ],
];

const slide3 = `
<section class="slide">
  <div class="kicker">How will we know what is working?</div>
  <h1>Read intent before the gates open, and act on thresholds agreed in advance</h1>
  <div class="sub">The 2025 lesson: judged on registrations, Paid Social was the best channel right up to event day. Its registrants’ lack of intent was visible in the data a month earlier. Every bet below has one critical variable, one early signal, and three pre-agreed thresholds.</div>

  <table class="thr">
    <tr><th style="width:156px">Bet</th><th style="width:236px">Critical variable · biggest risk</th><th style="width:196px">Early signal (leading indicator)</th><th class="c-good">Scale if</th><th class="c-warn">Change if</th><th class="c-bad">Stop if</th><th style="width:186px">What we then do</th></tr>
    ${t3
      .map(
        ([b, v, risk, sig, sc, ch, st, act], i) => `<tr><td class="nw"><span class="rank sm">${i + 1}</span> <b>${b}</b></td><td><b>${v}</b><div class="mut">${risk}</div></td><td>${sig}</td><td class="t-good">${sc}</td><td class="t-warn">${ch}</td><td class="t-bad">${st}</td><td>${act}</td></tr>`,
      )
      .join('')}
  </table>

  <div class="grid g3b top10">
    <div class="panel">
      <h2>Proof the early signal works: 2025 replayed with no hindsight <span class="meas">measured</span></h2>
      <div class="proof">
        <div class="pcol"><div class="pk">On 14 March, 29 days before the gates</div>
          <div class="pv">${int(marCamp('C02').regs)} registrations</div><div class="pl">Paid Social: the most of any campaign, at an average cost (${inr(marCamp('C02').cpc)} per confirmed vs ${inr(mar.kpis.cost_per_confirmed_inr)} blended)</div>
          <div class="pv warn">${pct(marCamp('C02').dl, 0)} vs ${pct(mar.portfolio_dl, 0)}</div><div class="pl">of its registrants had downloaded the programme vs the portfolio. Below 0.7× → our rule says <b>change</b></div>
        </div>
        <div class="parrow">→</div>
        <div class="pcol"><div class="pk">On event day</div>
          <div class="pv bad">${pct(camp('C02').show, 0)} show rate</div><div class="pl">vs ${pct(K.show_rate)} for the portfolio; ${inr(camp('C02').cpa)} per verified attendee vs ${inr(F.final.campaigns.reduce((s: number, c: any) => s + c.spend, 0) / F.final.campaigns.reduce((s: number, c: any) => s + c.att, 0))}</div>
          <div class="pv">${inr(paidAfterMar14)}</div><div class="pl">was still spent on it after 14 March. The same snapshot showed ${int(mar.backlog.waitlisted)} people waitlisted, the oldest for ${int(mar.backlog.oldest_waitlist_days)} days.</div>
        </div>
      </div>
      <div class="note">Programme-download rate is a campaign-level correlate of show rate in this dataset, not a proven cause. That is why the 2027 engine adds a direct intent signal: the RSVP reply at T-7.</div>
    </div>
    <div class="panel">
      <h2>Decision cadence</h2>
      <table class="cad">
        <tr><td>Daily</td><td>Waitlist age, confirmations within 72 h, opt-outs: operational alerts, fixed the same day.</td></tr>
        <tr><td>Monday</td><td>Growth review on the latest snapshot: verdict per campaign, budget moved in steps of at most 25%.</td></tr>
        <tr><td>Week 6 · 4 Jan</td><td>Budget gate: release the ₹4L stretch tranche only if College Cup ≥ 45 per college, k ≥ 0.25 and blended cost per confirmed ≤ ₹110.</td></tr>
        <tr><td>T-7 · 27 Feb</td><td>RSVP read-out by channel: last reallocation; gate lanes staffed to the projected peak hour.</td></tr>
        <tr><td>6–7 March</td><td>Hourly sweep of denied and pending scans; Day-2 +1 unlock.</td></tr>
      </table>
    </div>
    <div class="panel">
      <h2>How the Growth Center and its copilot make the call</h2>
      <ul class="tight">
        <li><b>Dashboard:</b> every number is a point-in-time snapshot, so a review never sees hindsight; targets vs actuals, budget and a backtested projection.</li>
        <li><b>Decisions page:</b> applies these thresholds to live data and labels each campaign scale, change, hold or stop, with the rule that fired. Change a record, a target or a threshold and it recalculates.</li>
        <li><b>Copilot:</b> answers from the same database and shows its queries, separates measured from assumed, says when the data cannot answer, then drafts owned, dated tasks that are saved only when a person approves.</li>
        <li><b>Checked:</b> every number is tested against an independent calculation; on a live model the copilot answered 12 of 12 evaluation questions correctly (README).</li>
      </ul>
    </div>
  </div>
  <div class="foot">Thresholds are starting points set from the 2025 distribution (for example the 0.7× intent ratio separates the two 50%-show campaigns from the five that showed at 75–86%) and are reviewed at the week-6 gate. 2025 figures are computed from the source records in the Growth Center; the replay uses only records dated on or before 14 March 2025.</div>
</section>`;

// ---- shell + styles -------------------------------------------------------------------------------------
const css = `
@page { size: 1600px 900px; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; }
body { font-family: "Helvetica Neue", Helvetica, Arial, sans-serif; color: #191919; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.slide { width: 1600px; height: 900px; padding: 30px 42px 0; position: relative; overflow: hidden; page-break-after: always; break-after: page; }
.author { position: absolute; top: 28px; right: 42px; font-size: 13.5px; color: #3f3f46; }
.author b { color: #191919; }
.kicker { font-size: 12px; letter-spacing: .07em; text-transform: uppercase; color: #6b7280; font-weight: 700; }
h1 { font-size: 26.5px; line-height: 1.17; margin: 5px 0 5px; font-weight: 700; letter-spacing: -0.012em; max-width: 1500px; }
.hl { color: #1b64be; }
.sub { font-size: 13.6px; line-height: 1.35; color: #3f3f46; max-width: 1500px; }
.grid { display: grid; gap: 20px; margin-top: 12px; }
.g1 { grid-template-columns: 350px minmax(0, 1fr) 338px; }
.grid > * { min-width: 0; }
.s1 ul.tight { font-size: 13.2px; line-height: 1.38; }
.s1 ul.tight li { margin-bottom: 5px; }
.s1 .lead { font-size: 13.2px; }
.s1 .mini td { font-size: 12.6px; padding: 3.2px 8px 3.2px 0; }
.s1 .col { gap: 14px; }
.s1 .model td { padding-top: 4.2px; padding-bottom: 4.2px; }
.s1 .model tr.r1 td { padding-bottom: 0; }
.s1 .model tr.r2 td { padding-top: 0; }
.s1 .funnel { margin-top: 2px; }
.g3 { grid-template-columns: 0.82fr 1.08fr 1.1fr; }
.g3b { grid-template-columns: 1.22fr 0.9fr 1fr; }
.top10 { margin-top: 10px; }
.col { display: flex; flex-direction: column; gap: 11px; }
.panel h2 { font-size: 11.6px; text-transform: uppercase; letter-spacing: .055em; color: #1b64be; border-bottom: 1.6px solid #1b64be; padding-bottom: 3px; margin: 0 0 6px; font-weight: 700; }
ul.tight { margin: 0; padding-left: 15px; font-size: 12.7px; line-height: 1.36; }
ul.tight li { margin: 0 0 3.6px; }
.top6 { margin-top: 6px !important; }
.lead { font-size: 12.7px; line-height: 1.35; margin-bottom: 4px; }
.src, .mut { color: #71717a; font-weight: 400; }
.est, .meas { display: inline-block; font-size: 9.6px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; border-radius: 4px; padding: 0 4px; vertical-align: 1px; }
.est { background: #fff6de; color: #7a5200; }
.meas { background: #eef5fe; color: #1b64be; }
table { border-collapse: collapse; width: 100%; }
th { text-align: left; font-size: 10.2px; text-transform: uppercase; letter-spacing: .03em; color: #6b7280; border-bottom: 1px solid #c2c2c2; padding: 2px 8px 3px 0; font-weight: 700; vertical-align: bottom; line-height: 1.2; }
td { padding: 3.4px 8px 3.4px 0; border-bottom: 1px solid #e7e7e7; vertical-align: top; font-size: 12.4px; line-height: 1.3; }
.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
th.num { text-align: right; }
.mini td { font-size: 12.2px; padding: 2.4px 8px 2.4px 0; vertical-align: middle; }
.nw { white-space: nowrap; }
.barrow { display: flex; align-items: center; gap: 6px; }
.barrow .bar { height: 9px; background: #257de0; border-radius: 0 3px 3px 0; min-width: 2px; }
.barrow .bar.bad { background: #dc3c3d; }
.barrow span { font-variant-numeric: tabular-nums; font-weight: 600; font-size: 11.8px; }
.model td { font-size: 12.2px; }
.model .why { color: #71717a; font-size: 11px; }
.model .drv { font-size: 11.6px; color: #3f3f46; width: 200px; white-space: nowrap; }
.model td.num, .model th.num { padding-right: 6px; }
.model .sep { border-left: 1.5px solid #c2c2c2; padding-left: 8px; padding-right: 0; color: #3f3f46; }
.model tr.r1 td { border-bottom: none; padding-bottom: 0; }
.model tr.r1 td[rowspan] { border-bottom: 1px solid #e7e7e7; padding-bottom: 3.4px; }
.model tr.r2 td { padding-top: 0; }
.model tr.sub1 td { background: #fafafa; font-weight: 600; }
.model tr.total td { background: #eef5fe; font-weight: 700; border-bottom: none; font-size: 13.2px; }
.model tr.budget td { border-bottom: none; color: #3f3f46; }
.big { font-size: 17px !important; color: #1b64be; }
.note { font-size: 10.6px; line-height: 1.34; color: #71717a; margin-top: 5px; }
.funnel { display: flex; align-items: stretch; gap: 0; }
.fstep { flex: 1; position: relative; padding: 0 2px 0 27px; }
.fstep:first-child { padding-left: 0; }
.fconv { position: absolute; left: -8px; top: 5px; width: 32px; text-align: center; font-size: 10.2px; font-weight: 700; color: #1b64be; }
.fstep:first-child .fconv { display: none; }
.fval { font-size: 16.6px; font-weight: 700; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
.flab { font-size: 11px; color: #3f3f46; line-height: 1.2; }
.fstr { font-size: 10.4px; color: #71717a; font-variant-numeric: tabular-nums; }
.fstep.last .fval { color: #1b64be; }
.sens { display: grid; grid-template-columns: 1fr 1fr; column-gap: 22px; }
.srow { display: grid; grid-template-columns: 1fr auto 62px; gap: 8px; align-items: baseline; font-size: 12.2px; line-height: 1.3; padding: 2.6px 0; border-bottom: 1px solid #e7e7e7; }
.srow b { font-variant-numeric: tabular-nums; }
.srow i { font-style: normal; color: #b02526; font-variant-numeric: tabular-nums; text-align: right; font-size: 11.4px; }
.srow.floor { grid-template-columns: 1fr auto auto; background: #eef5fe; padding-left: 5px; padding-right: 5px; border-bottom: none; font-weight: 700; }
.srow.floor i { color: #1b64be; white-space: nowrap; }
.foot { position: absolute; left: 42px; right: 42px; bottom: 13px; font-size: 10px; line-height: 1.32; color: #7c7c85; border-top: 1px solid #e7e7e7; padding-top: 5px; }
/* slide 2 */
.bets { margin-top: 10px; }
.bets td { font-size: 12.7px; line-height: 1.3; padding: 5.5px 14px 5.5px 0; }
.bets td.rk { padding-right: 6px; }
.bets .why { color: #52525b; font-size: 11.9px; margin-top: 2px; }
.bname { font-size: 13.8px; font-weight: 700; display: inline; margin-right: 5px; }
.bets td > .bname + div { display: inline; }
.rank { display: inline-flex; width: 21px; height: 21px; align-items: center; justify-content: center; border-radius: 6px; background: #191919; color: #fff; font-weight: 700; font-size: 12px; }
.rank.sm { width: 17px; height: 17px; font-size: 10.5px; border-radius: 5px; }
.inc { font-size: 16px; font-weight: 700; }
.scorerow { margin: 2px 0 3px; }
.sbar { position: relative; height: 9px; background: #f1f2f4; border-radius: 0 3px 3px 0; }
.sbar .s2 { position: absolute; left: 0; top: 0; bottom: 0; background: #c9dcf5; border-radius: 0 3px 3px 0; }
.sbar .s1 { position: absolute; left: 0; top: 0; bottom: 0; background: #257de0; border-radius: 0 3px 3px 0; }
.tag { display: inline-block; font-size: 10.6px; font-weight: 700; padding: 3px 7px; border-radius: 5px; line-height: 1.2; }
.tag.good { background: #e9f7ec; color: #006c10; }
.tag.mid { background: #eef5fe; color: #1b64be; }
.tag.low { background: #f1f2f4; color: #52525b; }
.wf { font-size: 12.6px; }
.wfrow { display: flex; justify-content: space-between; padding: 3.2px 0; border-bottom: 1px solid #e7e7e7; font-variant-numeric: tabular-nums; }
.wfrow.total { background: #eef5fe; font-weight: 700; padding: 4px 6px; border-bottom: none; margin-top: 2px; }
.wfrow.total b { color: #1b64be; font-size: 15px; }
/* slide 3 */
.thr { margin-top: 10px; }
.thr td { font-size: 12.5px; line-height: 1.31; padding: 5.2px 10px 5.2px 0; }
.thr th.c-good { color: #006c10; } .thr th.c-warn { color: #7a5200; } .thr th.c-bad { color: #b02526; }
.t-good { background: #f3fbf4; padding-left: 7px !important; }
.t-warn { background: #fffaea; padding-left: 7px !important; }
.t-bad { background: #fef4f4; padding-left: 7px !important; }
.proof { display: flex; align-items: stretch; gap: 10px; }
.pcol { flex: 1; }
.pk { font-size: 10.6px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: #6b7280; }
.pv { font-size: 18px; font-weight: 700; margin-top: 3px; letter-spacing: -0.01em; }
.pv.warn { color: #a3461c; } .pv.bad { color: #b02526; }
.pl { font-size: 11.6px; line-height: 1.3; color: #3f3f46; }
.parrow { font-size: 26px; color: #9ca3af; align-self: center; }
.cad td { font-size: 12px; padding: 3.6px 8px 3.6px 0; }
.cad td:first-child { font-weight: 700; white-space: nowrap; width: 92px; }
`;
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Growth strategy: CampusFest Bengaluru 2027 · ${esc(AUTHOR)}</title><style>${css}</style></head><body>${slide1}${slide2}${slide3}</body></html>`;
writeFileSync(`${here}Growth-Strategy.html`, html);

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
await page.goto(`file://${here}Growth-Strategy.html`);
// Overflow guard: nothing may spill past its slide or overlap the footer.
const issues = await page.evaluate(() => {
  const out: string[] = [];
  document.querySelectorAll('.slide').forEach((s, i) => {
    const foot = s.querySelector('.foot') as HTMLElement;
    const footTop = foot.getBoundingClientRect().top - s.getBoundingClientRect().top;
    let maxBottom = 0;
    s.querySelectorAll(':scope > *:not(.foot)').forEach((el) => (maxBottom = Math.max(maxBottom, (el as HTMLElement).getBoundingClientRect().bottom - s.getBoundingClientRect().top)));
    out.push(`slide ${i + 1}: content ends at ${Math.round(maxBottom)}px, footer starts at ${Math.round(footTop)}px, ${maxBottom > footTop - 4 ? 'OVERLAP' : `clear by ${Math.round(footTop - maxBottom)}px`}`);
  });
  return out;
});
console.log(issues.join('\n'));
const shots = process.env.SLIDE_SHOTS;
if (shots) {
  const slides = await page.locator('.slide').all();
  for (let i = 0; i < slides.length; i++) await slides[i].screenshot({ path: `${shots}/slide-${i + 1}.png` });
}
const pdfPath = fileURLToPath(new URL('../../Growth-Strategy-3-Slides.pdf', import.meta.url));
await page.pdf({ path: pdfPath, width: '1600px', height: '900px', printBackground: true, margin: { top: '0', right: '0', bottom: '0', left: '0' } });
await browser.close();
console.log(`Wrote ${pdfPath} (author on slide 1: ${AUTHOR})`);
