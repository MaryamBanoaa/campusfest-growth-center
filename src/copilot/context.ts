/** Per-turn workspace context attached to each user message (kept out of the system prompt so the prompt stays cacheable). */
import type { Db } from '../data/db';
import { getSetting } from '../data/schema';
import { getEvent, phaseFor } from '../data/metrics';
import { listTeam } from '../data/mutations';
import { todayIso } from '../data/format';

export function datasetStateOf(db: Db): { kind: 'original' | 'imported'; loaded_at: string; file: string } {
  return getSetting(db, 'dataset_state', { kind: 'original' as const, loaded_at: '', file: 'Attendee Dataset.xlsx (original, as provided)' });
}

export function buildContext(db: Db, route: string, notes: string[] = []): string {
  const ev = getEvent(db);
  const asOf = db.getAsOf();
  const campaigns = db.all<{ campaign_id: string; campaign_name: string; channel: string | null; owner_id: string | null; status: string }>(
    "SELECT c.campaign_id, c.campaign_name, c.channel, c.owner_id, COALESCE(m.status, 'active') AS status FROM campaigns c LEFT JOIN campaign_mgmt m ON m.campaign_id = c.campaign_id ORDER BY c.campaign_id",
  );
  const team = listTeam(db);
  const ds = datasetStateOf(db);
  const edits = Number(db.scalar("SELECT COUNT(*) FROM change_log WHERE entity IN ('campaign_daily','targets','source_row','dataset')") ?? 0);
  const lastEdit = db.get<{ at: string; entity: string; entity_id: string; action: string }>("SELECT at, entity, entity_id, action FROM change_log WHERE entity IN ('campaign_daily','targets','source_row','dataset','campaign') ORDER BY id DESC LIMIT 1");
  const lines = [
    '<workspace_context>',
    `today (real-world date, used for task due dates): ${todayIso()}`,
    `dashboard as-of date: ${asOf} (end of day, Asia/Kolkata) | phase at that date: ${phaseFor(asOf, ev)}`,
    `event: ${ev.event_name} | gates open ${ev.event_starts_at} | gates close ${ev.event_ends_at}`,
    `covered history window: ${ev.history_start} to ${ev.history_end} (no records exist outside it)`,
    `dataset: ${ds.kind === 'original' ? 'original source workbook' : `imported file "${ds.file}"`}${edits ? ` with ${edits} manual edit(s) applied in the tool${lastEdit ? `, latest: ${lastEdit.action} ${lastEdit.entity} ${lastEdit.entity_id} at ${lastEdit.at}` : ''}` : ', no manual edits'}`,
    `campaigns: ${campaigns.map((c) => `${c.campaign_id} ${c.campaign_name} [${c.channel ?? 'n/a'}, owner ${c.owner_id ?? 'none'}, ${c.status}]`).join('; ')}`,
    `team: ${team.map((t) => `${t.owner_id} ${t.owner_name}${t.role ? ` (${t.role})` : ''}`).join('; ')}`,
    `screen the user is on: ${route}`,
    ...notes.map((n) => `since your last reply: ${n}`),
    '</workspace_context>',
  ];
  return lines.join('\n');
}
