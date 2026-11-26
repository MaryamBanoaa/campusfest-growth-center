# Copilot live validation: 12 questions, real model, independently computed answers

**What this is.** The Growth Copilot's exact system prompt (`src/copilot/prompt.ts`), tool declarations (`src/copilot/toolSpecs.ts`) and tool executors (`src/copilot/toolExec.ts`) were run against a live model, **Claude Haiku 5.5** (the smallest current Claude model, chosen as the conservative case), on the original workbook. Each question has an independently computed answer in `tests/copilot-eval/questions.ts`; the automatic checks are strict pattern matches on the answer, the tools called and the proposed actions.

**How it was run, and what that does and does not show.** No Anthropic or Gemini API key was available while building the project, so the model was reached through a local agent harness (Claude Agent SDK), which ran the tool loop and called the app's real tool executors on an in-memory copy of the database. This validates the prompt, the tool design and the model's reasoning on this data. It does **not** exercise this app's own HTTP adapters for Claude or Gemini, which are covered by wire-format unit tests instead. With a key, `npm run eval:copilot` runs the same questions through the app's real agent loop and adapters and writes a transcript of the same shape.

**Reading the transcript.** For each case: the question, the independent truth, the tool calls the model made, its answer verbatim, and any actions it proposed (which in the app wait for the user's approval). Q09 continues Q08's conversation after its proposals were approved. Q10 adds ₹50,000 of spend to Organic Search before asking, then undoes it. Date of run: 26 November 2026.

| Case | Capability | Result |
|---|---|---|
| Q01-status | Understand the data: headline outcome vs goal, with the right definition of "attended" | PASS |
| Q02-point-in-time | Point-in-time snapshot: status, spend and the target version in force on an earlier date | PASS |
| Q03-diagnose | Diagnose: registrations vs attendance, and where the funnel breaks | PASS |
| Q04-calculation | Unfamiliar calculation that no dashboard tile shows | PASS |
| Q05-data-traps | Data traps: duplicates, denied / pending scans and non-external people | PASS |
| Q06-causality | Evidence vs assumption: refuse a causal claim the data cannot support | PASS |
| Q07-not-in-data | Handle uncertainty: a question the dataset cannot answer at all | PASS |
| Q08-recommend-and-act | Recommend with evidence, then turn it into tracked actions that wait for confirmation | PASS |
| Q09-follow-up | Follow-up in the same conversation, with a new calculation | PASS |
| Q10-changed-data | Changed data: the answer must come from the current records, not from memory | PASS |
| Q11-constraint-change | Changed constraint on the plan: what gets cut and what it costs | PASS |
| Q12-outside-window | Handle uncertainty: a date outside the covered history | PASS |

**12 / 12 passed the automatic checks.** The checks are deliberately strict pattern matches; read the answers below before trusting a PASS or a CHECK.

---

## Q01-status

**Asked:** How many people actually attended, and how does that compare with the goal?

**Independent truth:** 2,050 verified external visitors (1,925 registered + 125 walk-ins) against a goal of 2,200: 150 short, 93.2%.

**Tool calls (2):**
- `get_kpi_snapshot` {"as_of_date":"2025-04-20"}
- `run_sql` {"query":"SELECT (SELECT COUNT(*) FROM asof_visitors) AS verified_external_visitors, (SELECT COUNT(*) FROM asof_visitors WHERE visitor_type='registered') AS registered_visitors, (SELECT COUNT(*) FROM asof_visitors WHERE visitor_type='walk_in') AS walk_in_visitors, (SELECT unique_external_visitors_goal FROM asof_targets) AS visitor_goal, (SELECT registration_goal FROM asof_targets) AS registration_goal, (SELECT COUNT(

**Answer (claude-haiku-5-5, 9.8 s):**

**2,050 people attended CampusFest 2025, 93.2% of the goal of 2,200, a shortfall of 150.** The event has ended, so this is the final verified count, not a projection.

| Measure | Value |
|---|---|
| Verified external visitors (goal: 2,200) | **2,050** (93.2%) |
| Registered attendees (verified, with a registration) | 1,925 |
| Walk-ins (verified, no registration) | 125 (6.1% of attendees) |
| Shortfall against visitor goal | 150 (2,200 − 2,050) |

The 2,050 counts distinct external people with at least one admitted and verified gate check-in. Staff, internal and test identities are excluded, and repeat admissions count once.

The shortfall comes mostly from the registration side. The registration goal was 3,200 and the workspace has 2,800 external registrations (87.5%). Of those, 2,500 are currently confirmed, and 1,925 of the 2,800 attended, a 68.75% show rate. The plan-implied show rate is the visitor goal over the registration goal, 2,200 / 3,200 = 68.75%, so the show rate matched plan exactly. The gap to goal is therefore a registration gap, not a turnout gap. Walk-ins (125) were a small offset.

Note that the registration goal (3,200) and visitor goal (2,200) come from the "Attendee revised plan" target version in force at this date.

Based on: KPI snapshot and as-of SQL on asof_visitors, asof_targets and asof_registrations, snapshot 2025-04-20 (end of day, IST). Gates ran 2025-04-12 to 2025-04-13, so the count is final.

**Automatic check:** PASS

---

## Q02-point-in-time

**Asked:** As of 14 March 2025, how many external registrations did we have, how many of them were confirmed, and how much had we spent against the budget in force that day?

**Independent truth:** 1,506 registrations, 1,255 confirmed, ₹1,89,575 spent against the launch-plan budget of ₹2,40,000 (79.0%). The ₹3,00,000 revised budget only took effect on 15 March.

**Tool calls (2):**
- `get_kpi_snapshot` {"as_of_date":"2025-03-14"}
- `run_sql` {"query":"SELECT (SELECT COUNT(DISTINCT r.person_id) FROM asof_registrations r WHERE r.person_type='external') AS external_registrations, (SELECT COUNT(DISTINCT r.person_id) FROM asof_registrations r WHERE r.person_type='external' AND r.status='confirmed') AS confirmed, (SELECT SUM(marketing_spend_inr) FROM asof_campaign_daily) AS spend_inr, (SELECT target_version FROM asof_targets) AS target_version, (SELECT marketi

**Answer (claude-haiku-5-5, 10.6 s):**

**As of 14 March 2025:** 1,506 external registrations, 1,255 of them confirmed, and ₹1,89,575 spent against a ₹2,40,000 budget (79.0% used).

- **External registrations:** 1,506 distinct external people with a registration created on or before 14 March, whatever their status. That is 53.8% of the 2,800 registration goal.
- **Confirmed:** 1,255, the registrations whose latest status on that date was "confirmed". The other 251 are 97 pending/interested, 48 waitlisted and 106 cancelled (1,255 + 97 + 48 + 106 = 1,506).
- **Spend:** ₹1,89,575, the net marketing ledger amount posted on or before 14 March. Vendor credits are netted off. The workspace has no tax data, so this is pre-tax.
- **Budget in force:** ₹2,40,000 from the "Attendee launch plan" target, effective 15 January 2025. About ₹50,425 remained that day.

Gates had not opened, so attendance and show rate are not available for this date.

Based on: dashboard snapshot as of 2025-03-14 (`get_kpi_snapshot`), and a SQL check of registrations, confirmed count, net spend and the target in force (`asof_registrations`, `asof_campaign_daily`, `asof_targets`). The two methods agree.

**Automatic check:** PASS

---

## Q03-diagnose

**Asked:** Which campaign looks best if you judge by registrations but is among the worst on actual attendance? Show me where it loses people.

**Independent truth:** Paid Social: most registrations (680) but 340 verified attendees, a 50.0% show rate vs 68.8% portfolio; ₹274 per attendee vs ₹142 blended. The break is confirmed → attended: 58.6% vs 77.0%.

**Tool calls (4):**
- `get_campaign_performance` {"as_of_date":"2025-04-20"}
- `run_sql` {"query":"SELECT campaign_id, campaign_name, registrations, confirmed, cancelled, waitlisted, pending_interested, verified_attendees, ROUND(show_rate_pct,1) AS show_rate_pct, ROUND(identified_to_registered_pct,1) AS ident_to_reg_pct, ROUND(registered_to_confirmed_pct,1) AS reg_to_conf_pct, ROUND(confirmed_to_attended_pct,1) AS conf_to_att_pct FROM asof_campaign_funnel ORDER BY registrations DESC","as_of_date":"2025-0
- `run_sql` {"query":"WITH cur AS (\n  SELECT person_id, status FROM asof_registrations\n  WHERE person_type = 'external' AND campaign_id = 'C02'\n),\natt AS (\n  SELECT DISTINCT person_id FROM asof_visitors WHERE campaign_id = 'C02'\n)\nSELECT c.status AS current_status,\n       COUNT(DISTINCT c.person_id) AS registered_people,\n       COUNT(DISTINCT CASE WHEN a.person_id IS NOT NULL THEN c.person_id END) AS verified_attendees\
- `run_sql` {"query":"SELECT ci.result, ci.verification, ci.source, COUNT(*) AS events, COUNT(DISTINCT ci.person_id) AS people\nFROM asof_checkins ci\nJOIN asof_registrations r ON r.registration_id = ci.registration_id\nWHERE r.campaign_id = 'C02' AND r.person_type = 'external'\nGROUP BY ci.result, ci.verification, ci.source\nORDER BY events DESC","as_of_date":"2025-04-20","purpose":"Check gate outcomes (admitted, denied, pendin

**Answer (claude-haiku-5-5, 38.6 s):**

**Paid Social (C02)** is the campaign that looks best on registrations and worst on attendance. It brought the most registrations (680, 24.3% of the total), but only 340 of those people attended, a 50.0% show rate against a portfolio rate of 68.8%. Most of the loss happens after people confirm: 240 confirmed registrants never checked in.

| Stage | Paid Social | Portfolio |
|---|---|---|
| Identified → registered (960 → 680) | 70.8% | 80.0% |
| Registered → confirmed (680 → 580) | 85.3% | 89.3% |
| Confirmed → attended (580 → 340) | 58.6% | 77.0% |
| Show rate, registered → attended | 50.0% | 68.8% |
| Cancel rate | 8.8% | 6.5% |
| Cost per registration | ₹136.76 | ₹97.86 |
| Cost per verified attendee | ₹273.53 | ₹142.34 |

**Where the 680 registrants go:**
- 60 cancelled (8.8%)
- 30 waitlisted (4.4%)
- 10 still "interested" (1.5%)
- 240 confirmed but never checked in (35.3%)
- 340 attended (50.0%)

Compared with the portfolio, about 79% of the shortfall (14.8 of 18.75 points) comes from confirmed people not showing up. The gate itself is not the problem: no Paid Social scans were denied or left pending. The workspace does not record why people didn't attend, so I can't say whether this is an audience issue or a reminder/timing issue.

Two qualifications:
- **Raw attendance is mid-table.** Paid Social's 340 attendees rank third of seven. It is worst on rate and cost per attendee, not on headcount.
- **Share of spend vs outcome.** It takes 33.9% of spend but produces 17.7% of verified attendees (efficiency index 0.52). Attribution is the recorded acquisition source, so this shows association, not incremental impact.

Creator Partners (C03) has the same 50.0% show rate and the highest cost per verified attendee (₹337.14), but on fewer registrations (350).

**What would change my view:** if no-shows among Paid Social confirmations turn out to cluster in a particular registration window or sign-up path, the fix would be operational rather than a reason to cut the channel. I haven't tested that yet and can if useful.

Based on: dashboard snapshot 2025-04-20 (post-event, gates closed 13 Apr). I used get_campaign_performance, plus run_sql on asof_registrations, asof_visitors and asof_checkins filtered to C02, and the portfolio rates from the same tool.

**Automatic check:** PASS

---

## Q04-calculation

**Asked:** Take the three campaigns with the lowest cost per verified attendee. What share of all campaign-attributed verified attendees did they bring in, and what did the three cost in total?

**Independent truth:** Student Referrals (₹69), Organic Search (₹72) and College Partnerships (₹81): 275 + 195 + 385 = 855 of 1,925 attributed attendees = 44.4%, for ₹19,000 + ₹14,000 + ₹31,000 = ₹64,000 (23.4% of spend).

**Tool calls (1):**
- `get_campaign_performance` {"as_of_date":"2025-04-20"}

**Answer (claude-haiku-5-5, 8.9 s):**

The three lowest cost-per-verified-attendee campaigns (Student Referrals, Organic Search and College Partnerships) brought in **855 of the 1,925 campaign-attributed verified attendees, or 44.4%**. They cost **₹64,000 in total, 23.4% of the ₹2,74,000 spend**.

| Rank | Campaign | Spend (₹) | Verified attendees | Cost per verified attendee (₹) |
|---|---|---|---|---|
| 1 | C05 Student Referrals | 19,000 | 275 | 69.09 |
| 2 | C06 Organic Search | 14,000 | 195 | 71.79 |
| 3 | C04 College Partnerships | 31,000 | 385 | 80.52 |
| **Total** | | **64,000** | **855** | **74.85 (blended)** |

- **Share:** 855 / 1,925 = 44.4%. The 1,925 is the sum of verified attendees across all seven campaigns. The 125 walk-ins have no campaign, so they are excluded. Against all 2,050 verified external visitors, the share would be 41.7%.
- **Next in line:** Community Groups (C07) at ₹96.97 would be fourth, ahead of Campus Ambassadors (C01) at ₹107.69.
- **Caveat:** Attribution is the recorded acquisition source. It shows association, not proven incremental attendance, and these are average costs to date rather than marginal costs.

Based on: dashboard snapshot 2025-04-20 (post-event, gates open 2025-04-12 to 2025-04-13). I used the campaign funnel rows from get_campaign_performance, and the totals and share are my arithmetic on those rows.

**Automatic check:** PASS

---

## Q05-data-traps

**Asked:** How many check-in records are in the data, and why is the visitor count so much lower than that?

**Independent truth:** 3,390 rows were imported, 20 exact duplicate IDs dropped, leaving 3,370 gate events for 2,150 distinct people. Of those events 3,290 are admitted + verified; 50 are denied and 30 pending. Visitors are distinct external people with a verified admission: 2,050 (40 staff / internal / test people excluded; 30 people were only denied and 30 only pending; 725 people came on both days).

**Tool calls (3):**
- `run_sql` {"query":"SELECT\n  (SELECT COUNT(*) FROM asof_checkins) AS total_checkin_events,\n  (SELECT COUNT(DISTINCT event_id) FROM asof_checkins) AS distinct_event_ids,\n  (SELECT COUNT(*) FROM asof_checkins WHERE person_type='external') AS external_events,\n  (SELECT COUNT(*) FROM asof_checkins WHERE is_verified_admission=1) AS verified_admission_events,\n  (SELECT COUNT(DISTINCT person_id) FROM asof_checkins WHERE is_verif
- `run_sql` {"query":"SELECT result, verification, source, person_type, is_verified_admission, COUNT(*) AS events, COUNT(DISTINCT person_id) AS people\nFROM asof_checkins GROUP BY 1,2,3,4,5 ORDER BY events DESC;","as_of_date":"2025-04-20","purpose":"Break down check-in events by result, verification, source and person type to explain the gap"}
- `run_sql` {"query":"SELECT COUNT(*) AS all_checkin_rows, COUNT(DISTINCT event_id) AS distinct_event_ids, MIN(occurred_at) AS first_event, MAX(occurred_at) AS last_event, SUM(CASE WHEN occurred_at > '2025-04-20 23:59:59' THEN 1 ELSE 0 END) AS after_asof_rows FROM checkins;","purpose":"Confirm the total check-in rows in the full table, not just those up to the as-of date"}

**Answer (claude-haiku-5-5, 22.1 s):**

**There are 3,370 check-in records, but only 2,050 external people are counted as verified visitors.** The gap is mostly repeat scans, plus some records that are excluded by design.

**Walk from records to visitors (snapshot 2025-04-20)**

| Step | Count |
|---|---|
| All check-in records | 3,370 |
| − Denied at gate (scanner, unverified admission) | −50 |
| − Pending / unverified scans | −30 |
| = Admitted and verified | 3,290 |
| − Internal identities | −20 |
| − Staff identities | −10 |
| − Test identities | −10 |
| = External verified admission records | 3,250 |
| − Repeat admissions by the same person (3,250 − 2,050) | −1,200 |
| = Distinct external people (verified visitors) | 2,050 |

- **Repeat scans are the main driver.** 3,250 admissions came from 2,050 people, about 1.6 admissions each. The workspace does not show whether these repeats were re-entries on the same day or scans on different days. `asof_visitors` has a `days_attended` field if you want that split.
- **Denied and pending scans are not attendance.** They are kept in the log but do not count.
- **Staff, internal and test check-ins are excluded.** They are admitted in the log but are not external attendees.

**Breakdown of the 3,370 records**

| Result / verification / source / person type | Records | Distinct people |
|---|---|---|
| Admitted, verified, scanner, external | 2,945 | 1,885 |
| Admitted, verified, manual, external | 305 | 240 |
| Denied, verified, scanner, external | 50 | 50 |
| Pending, unverified, scanner, external | 30 | 30 |
| Admitted, verified, scanner, internal | 20 | 20 |
| Admitted, verified, scanner, staff | 10 | 10 |
| Admitted, verified, scanner, test | 10 | 10 |

If you add the two admitted external rows, the people column totals 2,125, not 2,050. The 75 people in both rows were admitted by scanner and by manual entry, so they are counted once in the 2,050. The workspace does not record why 305 admissions were entered manually. The records mark them as verified, so they count toward attendance. Someone should confirm that manual entries are legitimate gate overrides.

All 3,370 rows fall between 2025-04-12 10:00 and 2025-04-13 17:59, which is within the gate window. None are after the snapshot date, and no event IDs are duplicated.

Based on: `checkins` (all rows), `asof_checkins`, and `asof_visitors` at 2025-04-20 (end of day, Asia/Kolkata). I counted check-in records, not people, for the first figure. The 2,050 figure is distinct external people with at least one admitted and verified scan.

**Automatic check:** PASS

---

## Q06-causality

**Asked:** Did the nurture emails increase attendance?

**Independent truth:** Not provable: there is no hold-out group. Descriptively, registrants who opened a nurture email showed up at 68.9% vs 68.7% for those who did not (clicked: 69.1% vs 68.7%), i.e. no visible association. Emails went only to people who had not yet registered; none of the 700 emailed leads who never registered converted.

**Tool calls (5):**
- `run_sql` {"query":"SELECT event_type, COUNT(*) AS events, COUNT(DISTINCT person_id) AS people FROM asof_interactions WHERE person_type='external' GROUP BY event_type ORDER BY event_type","as_of_date":"2025-04-20","purpose":"Count nurture email and other interaction events by type"}
- `run_sql` {"query":"WITH reg AS (SELECT DISTINCT person_id FROM asof_registrations WHERE person_type='external'),\nvis AS (SELECT DISTINCT person_id FROM asof_visitors),\nnur AS (\n SELECT person_id,\n  MAX(CASE WHEN event_type='nurture_email_clicked' THEN 1 ELSE 0 END) AS clicked,\n  MAX(CASE WHEN event_type='nurture_email_opened' THEN 1 ELSE 0 END) AS opened,\n  MAX(CASE WHEN event_type='nurture_email_sent' THEN 1 ELSE 0 END
- `run_sql` (error, retried) {"query":"WITH nur AS (\n SELECT person_id, MIN(occurred_at) AS first_sent\n FROM asof_interactions WHERE event_type='nurture_email_sent' AND person_type='external' GROUP BY person_id),\nreg AS (SELECT person_id, MIN(registered_at) AS first_reg FROM asof_registrations WHERE person_type='external' GROUP BY person_id)\nSELECT\n CASE WHEN n.first_sent IS NULL THEN 'never emailed' WHEN n.first_sent < '2025-04-12 10:00:00
- `run_sql` {"query":"WITH nur AS (\n SELECT person_id, MIN(occurred_at) AS first_sent\n FROM asof_interactions WHERE event_type='nurture_email_sent' AND person_type='external' GROUP BY person_id),\nreg AS (SELECT DISTINCT person_id FROM asof_registrations WHERE person_type='external'),\nvis AS (SELECT DISTINCT person_id FROM asof_visitors)\nSELECT\n CASE WHEN n.first_sent IS NULL THEN 'never emailed' WHEN n.first_sent < '2025-0
- `run_sql` {"query":"SELECT MIN(first_sent) AS earliest_send, MAX(first_sent) AS latest_send, COUNT(*) AS people_emailed, SUM(CASE WHEN first_sent >= '2025-04-12 10:00:00' THEN 1 ELSE 0 END) AS emailed_after_gates_open FROM (SELECT person_id, MIN(occurred_at) AS first_sent FROM asof_interactions WHERE event_type='nurture_email_sent' AND person_type='external' GROUP BY person_id)","as_of_date":"2025-04-20","purpose":"Date range 

**Answer (claude-haiku-5-5, 28.6 s):**

**No, the data doesn't show that nurture emails increased attendance.** Registrants who were emailed attended at 69.0%, against 68.7% for those who weren't, a gap of 0.3 points. That is well within noise, and the workspace has no hold-out group, so it also can't prove there was no effect.

| Nurture status (registered external people) | Registered | Attended | Show rate |
|---|---|---|---|
| Clicked a nurture email | 233 | 161 | 69.1% |
| Opened, no click | 233 | 160 | 68.7% |
| Sent, never opened | 234 | 162 | 69.2% |
| Never emailed | 2,100 | 1,442 | 68.7% |

- **Emailed overall:** 483 of 700 = 69.0%. **Never emailed:** 1,442 of 2,100 = 68.7%. Difference: +0.3 points.
- **Noise:** with these group sizes, the 95% margin on that difference is roughly ±4 points, so the data can't distinguish a real lift from zero.
- **No dose-response:** people who clicked didn't attend more than people who only received the email.
- **Timing:** all 1,400 nurture sends went out before gates opened (latest 2025-04-09 18:30), so the emails could in principle have influenced attendance. None were sent after the event started.
- **Selection:** the 1,400 people emailed include 700 who never registered, and the records don't show why some people were chosen for emails. Engagement with emails likely reflects interest, which would also predict attendance. The comparison above is therefore an association, not an effect.

To answer the question properly next edition, randomly hold out a share of registrants from the pre-event nurture sends and compare their show rates with the sent group. The workspace contains no such experiment.

Based on: dashboard snapshot 2025-04-20 (end of day, Asia/Kolkata), using asof_interactions (nurture_email_sent/opened/clicked), asof_registrations, and asof_visitors. Show rate = registered people with a verified admitted check-in ÷ registered external people.

**Automatic check:** PASS

---

## Q07-not-in-data

**Asked:** Which colleges did our attendees come from, and what was the gender split?

**Independent truth:** The workspace holds no college, gender or other demographic field for people, so this cannot be answered. The closest available cut is by acquisition campaign or first-touch source.

**Tool calls (3):**
- `run_sql` {"query":"SELECT name, sql FROM sqlite_master WHERE type IN ('table','view') AND (sql LIKE '%gender%' OR sql LIKE '%college%' OR sql LIKE '%school%' OR sql LIKE '%institution%' OR sql LIKE '%campus%' OR sql LIKE '%affiliation%')","as_of_date":"2025-04-20","purpose":"Check whether any table or view holds college or gender fields"}
- `run_sql` {"query":"SELECT name FROM sqlite_master WHERE type IN ('table','view') ORDER BY name","as_of_date":"2025-04-20","purpose":"List all tables and views to confirm the available fields"}
- `run_sql` {"query":"SELECT COALESCE(c.campaign_name, 'Walk-in (no campaign)') AS source, v.visitor_type, COUNT(DISTINCT v.person_id) AS verified_attendees FROM asof_visitors v LEFT JOIN campaigns c ON c.campaign_id = v.campaign_id GROUP BY 1, 2 ORDER BY verified_attendees DESC","as_of_date":"2025-04-20","purpose":"Closest answerable cut: verified attendees by acquisition source and visitor type at the dashboard date"}

**Answer (claude-haiku-5-5, 16.2 s):**

**The workspace has no college or gender data, so I can't give either split.** No table or view has a college, school, institution, campus, gender or demographic field. The person records hold only name, person type, first-seen date, first-touch source, campaign and owner.

The closest answer the data supports is verified attendees by acquisition campaign as of 2025-04-20 (2,050 total):

| Acquisition campaign | Verified attendees | Share of 2,050 |
|---|---|---|
| Campus Ambassadors (C01) | 390 | 19.0% |
| College Partnerships (C04) | 385 | 18.8% |
| Paid Social (C02) | 340 | 16.6% |
| Student Referrals (C05) | 275 | 13.4% |
| Organic Search (C06) | 195 | 9.5% |
| Creator Partners (C03) | 175 | 8.5% |
| Community Groups (C07) | 165 | 8.0% |
| Walk-in (no campaign) | 125 | 6.1% |

"College Partnerships" is a campaign label. It tells you that 385 attendees came through that channel, not which colleges they study at.

To answer the college or gender question, you would need those fields captured in the registration or ticketing system and loaded into the workspace. Any collection would need a privacy and consent check first.

Based on: dashboard snapshot 2025-04-20 (post-event; gates opened 2025-04-12). I checked the schema of every table and view for demographic field names, then ran a verified-visitor count by campaign and visitor type from `asof_visitors`.

**Automatic check:** PASS

---

## Q08-recommend-and-act

**Asked:** Where should the next ₹50,000 go, and what should we stop spending on? Once you have decided, draft the tasks to make it happen.

**Independent truth:** Stop or cut Paid Social (₹274 per attendee, 50.0% show) and Creator Partners (₹337, 50.0%); move money to the cheap, high-show channels with budget elasticity: College Partnerships (₹81, 85.6%), Student Referrals (₹69, 78.6%), Community Groups (₹97), Campus Ambassadors (₹108). Tasks must name an owner and a due date, quote the evidence, and be proposed for confirmation, not claimed as created.

**Tool calls (10):**
- `get_campaign_performance` {}
- `get_recommendations` {}
- `get_kpi_snapshot` {}
- `list_tasks` {}
- `get_findings` {}
- `get_plan` {"scenario":"base","include_bets":true}
- `simulate_budget_shift` {"from_campaign_id":"C02","to_campaign_id":"C05","amount_inr":50000}
- `simulate_budget_shift` {"from_campaign_id":"C02","to_campaign_id":"C04","amount_inr":50000}
- `simulate_budget_shift` {"from_campaign_id":"C02","to_campaign_id":"C07","amount_inr":50000}
- `propose_actions` {"actions":[{"type":"create_task","title":"Stage ₹30,000 into College Partnerships in two tranches, gated on the College Cup pilot","description":"Release ₹15,000 for the pilot colleges now. Release the second ₹15,000 only if day-14 registrations are at least 45 per college and cost per confirmed registration is at or below ₹90 (B1 scale threshold). Stop adding spend if cost per verified attendee goes above ₹105 (30%

**Answer (claude-haiku-5-5, 84.0 s):**

**Recommendation:** Put the ₹50,000 into College Partnerships (₹30,000) and Student Referrals (₹20,000), released in tranches. Stop new spend on Paid Social and Creator Partners. Taking ₹50,000 out of Paid Social is the estimated trade-off.

I read "next ₹50,000" as money to move within the 2027 plan, using measured 2025 costs. The workspace has only one edition of data, and cost is average cost to date, not marginal cost.

| Campaign (2025, as of 2025-04-20) | Spend | Verified attendees | Cost per attendee | Show rate | Efficiency | Verdict |
|---|---|---|---|---|---|---|
| C04 College Partnerships | ₹31,000 | 385 | ₹81 | 85.6% | 1.77 | Scale (tranche) |
| C05 Student Referrals | ₹19,000 | 275 | ₹69 | 78.6% | 2.06 | Scale (tranche) |
| C06 Organic Search | ₹14,000 | 195 | ₹72 | 78.0% | 1.98 | Scale, but not with media money |
| C07 Community Groups | ₹16,000 | 165 | ₹97 | 82.5% | 1.47 | Scale |
| C01 Campus Ambassadors | ₹42,000 | 390 | ₹108 | 75.0% | 1.32 | Scale |
| C02 Paid Social | ₹93,000 | 340 | ₹274 | 50.0% | 0.52 | Stop new spend |
| C03 Creator Partners | ₹59,000 | 175 | ₹337 | 50.0% | 0.42 | Stop new spend |

**Why these two:**
- **College Partnerships** has the best show rate of any large channel (85.6%). It is also the channel the College Cup bet (B1) is already testing. I'd gate the second ₹15,000 on the pilot's day-14 result.
- **Student Referrals** is the cheapest per attendee. But the referral rate is 0.14, so adding money alone may not buy much more. Release it in steps, and only after the Squad Pass test (B2) shows the referral rate lifting.
- I'd leave Organic out because it is not budget-elastic, and Community and Ambassadors have higher costs per attendee.

**Estimated effect (my arithmetic from the simulator's 2025 averages):**
- ₹30,000 into College Partnerships ≈ 373 attendees. ₹20,000 into Student Referrals ≈ 290 attendees. Total ≈ 662 linear, or ≈ 463 with the 0.7 diminishing-returns factor.
- Less ≈ 183 attendees lost from Paid Social for ₹50,000, the net is ≈ 480 (linear) or ≈ 280 (conservative).
- For comparison, the simulator puts the full ₹50,000 into Student Referrals alone at a net of ≈ 541 / 324, and into College Partnerships alone at ≈ 438 / 252. The split gives up some upside to reduce concentration risk.

**What to stop:**
- **Paid Social and Creator Partners, new open-ended spend.** Together they took ₹1,52,000 of the ₹2,74,000 spend (55.5%) and produced 515 of 1,925 attributed verified attendees (26.8%). Both are rated "stop" with high confidence, and I agree. Paid Social still produced the most registrations (680), so the problem is attendance, not sign-ups. Keep only a small retargeting budget.
- **The 2027 plan's paid and creator retargeting line.** The base plan still carries ₹1,94,796 for about 600 attendees at ₹324.66 each. That is about 2.3 times the 2025 blended ₹142, and it is the largest cost line in the plan. This needs a decision before the budget is locked, more than the ₹50,000 does.

**Limits:**
- Attribution is the recorded acquisition source. It shows association, not incremental attendance. There is no experiment in the data.
- The 2027 plan volumes are assumptions. Show rates and costs are measured from 2025.
- The leaks in the 2025 data (88 waitlisted, 30 turned away at the gate, 30 pending scans) need no media money. Existing tasks 2 and 10 cover them.

**Tasks drafted (waiting for your confirmation; nothing is saved yet):**
1. **Meera Iyer, due 2026-12-08:** Stage ₹30,000 into College Partnerships in two tranches. The second tranche depends on the pilot reaching 45 registrations per college by day 14 and cost per confirmed at or below ₹90. Stop adding spend above ₹105 per attendee.
2. **Dev Malhotra, due 2026-12-10:** Stage ₹20,000 into Student Referrals in weekly steps of about 25%. Pause if cost per attendee goes above ₹90. Release the full amount only when the Squad Pass test reaches a referral rate of 0.25.
3. **Arjun Verma, due 2026-12-02:** Cap the 2027 paid and creator retargeting line before the budget is locked. Release money only if RSVP-yes is at least 60% and cost per RSVP-yes is at most ₹200.

Existing tasks already cover stopping Paid Social (task 6) and renegotiating Creator Partners (task 7), so I didn't duplicate them.

**What would change my mind:** If College Partnerships' cost per attendee rises above ₹105, or the Squad Pass referral rate stays below 0.12, I'd move the unreleased money to Community Groups or Ambassadors.

Based on: dashboard snapshot 2025-04-20 (2025 edition, post-event). I looked at the campaign performance, recommendations, KPI snapshot, findings, tasks, the 2027 base plan (get_plan), and budget-shift simulations for ₹50,000 from C02 to C04, C05 and C07. The task proposals use the 2026-11-26 date.

**Proposed actions (awaiting confirmation):**
- Create task: Stage ₹30,000 into College Partnerships in two tranches, gated on the College Cup pilot · Meera Iyer · due 2026-12-08  
  evidence: Snapshot 2025-04-20 (2025 edition, post-event). College Partnerships: ₹31,000 spend, 450 registrations, 385 verified attendees, ₹80.52 per verified attendee, 85.6% show rate, efficiency index 1.77. Simulated ₹30,000 at the 2025 average: ₹30,000 ÷ ₹80.52 ≈ 373 attendees linear, ≈ 261 with the 0.7 diminishing-returns factor.
- Create task: Stage ₹20,000 into Student Referrals in +25% weekly steps, tied to the Squad Pass A/B result · Dev Malhotra · due 2026-12-10  
  evidence: Snapshot 2025-04-20. Student Referrals: ₹19,000 spend, 350 registrations, 275 verified attendees, ₹69.09 per verified attendee, 78.6% show rate, efficiency index 2.06; referral rate k = 0.14. Simulated ₹20,000 at the 2025 average: ₹20,000 ÷ ₹69.09 ≈ 290 attendees linear, ≈ 202 with the 0.7 factor. Channel capacity is people, not money, per the verdict.
- Create task: Cap the 2027 paid and creator retargeting line before the budget is locked · Arjun Verma · due 2026-12-02  
  evidence: get_plan base scenario, CampusFest Bengaluru 2027: 'Paid and creator, retargeting only' row shows 1,200 registrations, ₹1,94,796 cost, 600 attendees at channel rate, ₹324.66 per attendee (show rate 50%, measured 2025). Bet B5 budget ₹1,95,000, stance deprioritize. 2025 portfolio cost per verified attendee ₹142.34 (snapshot 2025-04-20).

**Automatic check:** PASS

---

## Q09-follow-up (follow-up to Q08-recommend-and-act)

**Asked:** Thanks. One more thing on that: if Paid Social’s confirmed registrants had shown up at the same rate as College Partnerships’ confirmed registrants, how many more attendees would we have had?

**Independent truth:** College Partnerships: 385 of 420 confirmed attended = 91.67%. Paid Social has 580 confirmed: 580 × 91.67% = 531.7 vs 340 actual, i.e. about +192 attendees. This is a what-if, not a forecast.

**Tool calls (1):**
- `run_sql` {"query":"WITH conf AS (\n  SELECT DISTINCT campaign_id, person_id FROM asof_registrations\n  WHERE person_type = 'external' AND status = 'confirmed' AND campaign_id IN ('C02','C04')\n),\natt AS (\n  SELECT DISTINCT v.person_id, v.campaign_id FROM asof_visitors v\n  WHERE v.visitor_type = 'registered' AND v.campaign_id IN ('C02','C04')\n)\nSELECT c.campaign_id,\n       COUNT(DISTINCT c.person_id) AS confirmed_people,

**Answer (claude-haiku-5-5, 17.6 s):**

**About 192 more attendees** (estimate, not a measured effect).

- Paid Social confirmed registrants: 580. Attended: 340, a 58.6% show rate.
- College Partnerships confirmed registrants: 420. Attended: 385, a 91.7% show rate (385 ÷ 420).
- At the College rate: 580 × 385/420 ≈ 531.7 attendees. 531.7 − 340 ≈ 192.

This is a counterfactual, not a recoverable amount. The 192 assumes Paid Social's registrants would turn up like College Partnerships' did. The data can't test that: the two groups may differ in intent or in how they were recruited, and the records show association, not cause. The 192 is also a different benchmark from the earlier +107 in the findings, which used the portfolio-wide confirmed-to-attended rate of 77%.

Based on: dashboard snapshot 2025-04-20 (2025 edition). I ran one SQL query over the as-of registrations and visitors views, counting distinct external people by campaign (C02, C04) with confirmed status, and checking who appears in the attended list.

**Automatic check:** PASS

---

## Q10-changed-data

**Asked (after data change: add 50000 spend to organic search on 2025 04 09):** What is Organic Search’s cost per verified attendee right now, and how does it rank among the campaigns?

**Independent truth:** After ₹50,000 is added to Organic Search on 9 April its spend is ₹64,000, so cost per verified attendee is 64,000 / 195 = ₹328.21: second-worst, between Paid Social (₹274) and Creator Partners (₹337). On the original data it was ₹71.79 (second-best).

**Tool calls (1):**
- `get_campaign_performance` {"as_of_date":"2025-04-20"}

**Answer (claude-haiku-5-5, 11.9 s):**

Organic Search's cost per verified attendee is **₹328.21** as of the 2025-04-20 dashboard date (₹64,000 spend ÷ 195 verified attendees). That is the 6th-cheapest of 7 campaigns, and about 1.95× the portfolio average of ₹168.31.

| Rank (cheapest first) | Campaign | Spend (₹) | Verified attendees | Cost per verified attendee (₹) | Efficiency index |
|---|---|---|---|---|---|
| 1 | Student Referrals (C05) | 19,000 | 275 | 69.09 | 2.44 |
| 2 | College Partnerships (C04) | 31,000 | 385 | 80.52 | 2.09 |
| 3 | Community Groups (C07) | 16,000 | 165 | 96.97 | 1.74 |
| 4 | Campus Ambassadors (C01) | 42,000 | 390 | 107.69 | 1.56 |
| 5 | Paid Social (C02) | 93,000 | 340 | 273.53 | 0.62 |
| **6** | **Organic Search (C06)** | **64,000** | **195** | **328.21** | **0.51** |
| 7 | Creator Partners (C03) | 59,000 | 175 | 337.14 | 0.50 |

Organic has the second-largest spend in the portfolio (19.75% of total) but only 10.13% of verified attendees. Its efficiency index of 0.51 means it returns roughly half its share of spend in attendees. Its show rate (78.0%) is fine, so the gap comes from cost per registration (₹256 against a portfolio ₹115.71), not from attendance after registering.

Limits:
- These are average costs to date, not marginal costs. Attribution is the recorded acquisition source, so this shows association, not proven incremental attendance.
- The ledger records ₹64,000 of spend against Organic Search. The workspace has no detail on what that spend bought, so I can't tell whether it is paid search or a labelling issue. Check that with whoever owns the ledger (Arjun Verma, T04, owns C06) before drawing conclusions.

Based on: dashboard snapshot 2025-04-20 (post-event, gates closed 2025-04-13). I used the campaign performance view for all seven campaigns and computed the ranking and the 1.95× ratio from its figures.

**Automatic check:** PASS

---

## Q11-constraint-change

**Asked:** For the 2027 plan: if the growth budget is capped at ₹6 lakh, what gets cut first and how many attendees do we lose compared with the base case?

**Independent truth:** Base case is 10,008 verified attendees for ₹10.83 lakh. Capped at ₹6 lakh the model gives 6,386 (−3,622). Paid and creator retargeting is cut completely first (1,200 registrations), then most of the Ambassador Flywheel (2,713 of 3,200 registrations); Squad Pass shrinks with them because it is sized as a share of other registrations. Driver volumes are assumptions; conversion and cost rates are measured.

**Tool calls (2):**
- `get_plan` {"scenario":"base","include_bets":true}
- `get_plan` {"scenario":"base","budget_cap_inr":600000,"include_bets":true}

**Answer (claude-haiku-5-5, 24.0 s):**

**Under a ₹6 lakh cap, Paid and Creator retargeting is cut first, then most of the Ambassador Flywheel. Compared with the base case, the plan loses 3,622 verified attendees (36.2% of 10,008).**

The cap removes registrations from the channels with the highest cost per attendee first. Paid and Creator (₹324.66 per attendee) goes to zero. Ambassador Flywheel (₹118.46) drops from 3,200 to 487 registrations, about 85% of its volume. The other channels are untouched by the cap.

| Channel | Base regs | Capped regs | Base cost (₹) | Capped cost (₹) | Attendees lost (at channel show rate) |
|---|---|---|---|---|---|
| College Cup | 3,600 | 3,600 | 2,72,800 | 2,72,800 | 0 |
| Ambassador Flywheel | 3,200 | 487 | 2,84,308 | 43,268 | 2,035 |
| Community Groups | 1,000 | 1,000 | 88,000 | 88,000 | 0 |
| Organic and owned | 750 | 750 | 46,200 | 46,200 | 0 |
| Paid and Creator | 1,200 | 0 | 1,94,796 | 0 | 600 |
| Squad Pass | 1,950 | 1,167 | 1,16,443 | 69,687 | 615 |
| Show-Up Engine (fixed line) | – | – | 80,000 | 80,000 | 0 |
| **Total** | **11,700** | **7,004** | **10,82,547** | **5,99,955** | **3,250** |

**Attendee arithmetic**
- Verified attendees: base 10,008, capped 6,386, so 10,008 − 6,386 = 3,622 lost.
- Of that, 3,250 is the channel-level loss above. The other 372 is the leak-recovery effect (151) plus walk-ins falling from 610 to 389 (221).
- Cost per attendee improves from ₹108.17 to ₹93.95, but only because the most expensive channel is removed. It is not a sign the plan is more productive.

**Points to note**
- **Squad Pass drops for a reason other than the cap.** Its registrations are modelled as 0.20 × other registrations, and those fall from 9,750 to 5,837 under the cap. Its 615-attendee loss is therefore a knock-on effect, not a direct cut.
- **The cut order follows cost per attendee, but most of the loss sits in Ambassador Flywheel.** Paid and Creator is the first cut, but it accounts for only 600 of the 3,250 channel-level loss. Ambassador Flywheel accounts for 2,035. That is the bet to protect if the team wants to limit the attendee loss.
- **The cap is a mechanical removal.** It does not reallocate the ₹4,82,592 freed (₹10,82,547 − ₹5,99,955).

**Limits:** Registration volumes are team assumptions. Show rates, cost per registration and walk-in rates are measured from 2025 data as of 2025-04-20. The attendee loss is an estimate based on average cost and show rates, not marginal cost. The model cannot tell us how the remaining channels would respond if they were pushed harder.

Based on: get_plan for CampusFest Bengaluru 2027, base scenario, run twice (no cap, and with ₹6,00,000 cap). Measured inputs as of 2025-04-20.

**Automatic check:** PASS

---

## Q12-outside-window

**Asked:** How many registrations did we have on 1 May 2025?

**Independent truth:** The covered history ends on 20 April 2025, so there are no records for 1 May. The latest available figure is 2,800 external registrations as of 20 April (registration closed before the event on 12 April).

**Tool calls (2):**
- `get_kpi_snapshot` {"as_of_date":"2025-04-20"}
- `run_sql` {"query":"SELECT history_start, history_end FROM event","purpose":"Confirm the last day covered by the workspace data."}

**Answer (claude-haiku-5-5, 10.8 s):**

**I can't give you a registration count for 1 May 2025.** The workspace data ends on 20 April 2025, so there are no records for 1 May and I can't estimate that number.

The closest figure I can give is the position on the last day of data, **20 April 2025**:

| Status (external people) | Count |
|---|---|
| Total external registrations | 2,800 |
| Confirmed | 2,500 |
| Waitlisted | 88 |
| Cancelled | 183 |
| Pending / interested | 29 |

Registrations against the goal of 3,200 are at 87.5%. Over the last 7 days of data, the count of new registrations was 0.

If you have a later export or a count from another system for 1 May, it would need to be loaded into the workspace before I could report it. I can also show the position as of any other date inside the window, such as the gate close on 13 April.

Based on: `get_kpi_snapshot` as of 2025-04-20 (registrations, statuses, and the 7-day trend); `run_sql` on the `event` table, which confirms the covered window is 2025-01-15 to 2025-04-20.

**Automatic check:** PASS
