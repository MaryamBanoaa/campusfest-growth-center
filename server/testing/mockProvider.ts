/**
 * TEST DOUBLE, not a language model.
 *
 * Used only by the automated end-to-end test (COPILOT_PROVIDER=mock) to exercise the real tool loop, the evidence
 * panel and the confirm-before-write flow without an API key. It follows a fixed script and has no reasoning.
 * The UI labels it as a test double and it is never selected unless that environment variable is set.
 */
import type { ChatMessage, ChatRequest, ChatResponse, ToolCall, ToolResult } from '../../src/copilot/types';

const strip = (s: string) => s.replace(/<workspace_context>[\s\S]*?<\/workspace_context>/, '').trim();
let n = 0;
const call = (name: string, input: Record<string, unknown>): ToolCall => ({ id: `mock_${Date.now().toString(36)}_${n++}`, name, input });

export function mockChat(req: ChatRequest): ChatResponse {
  const msgs = req.messages;
  let lastUser = -1;
  for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === 'user') { lastUser = i; break; }
  const question = strip((msgs[lastUser] as Extract<ChatMessage, { role: 'user' }>).content).toLowerCase();
  const results: ToolResult[] = msgs.slice(lastUser + 1).flatMap((m) => (m.role === 'tool' ? m.results : []));
  const has = (name: string) => results.find((r) => r.name === name);
  const respond = (text: string, toolCalls: ToolCall[] = []): ChatResponse => ({
    provider: 'mock' as any,
    model: 'scripted test double',
    text,
    toolCalls,
    raw: { provider: 'mock' as any, payload: null },
    stopReason: toolCalls.length ? 'tool_use' : 'end',
    usage: { inputTokens: 0, outputTokens: 0 },
  });

  if (/weather|gender|age of|which college/.test(question)) return respond('[test double] The workspace does not contain that information, so it cannot be answered from the data.');

  if (/task|assign/.test(question)) {
    if (!has('list_tasks')) return respond('', [call('list_tasks', {}), call('get_findings', {})]);
    if (!has('propose_actions')) {
      const findings: any = has('get_findings')?.content;
      const tasks: any = has('list_tasks')?.content;
      const today: string = tasks?.today ?? '2026-12-01';
      const due = new Date(Date.parse(today) + 5 * 86400000).toISOString().slice(0, 10);
      const owner = tasks?.team?.[0]?.owner_id ?? null;
      const actions = (findings?.findings ?? [])
        .filter((f: any) => f.suggested_task)
        .slice(0, 2)
        .map((f: any) => ({ type: 'create_task', title: f.suggested_task.title, owner_id: f.suggested_task.owner_id ?? owner, due_date: due, priority: f.suggested_task.priority, campaign_id: f.campaign_id ?? undefined, evidence: `As of ${findings.as_of_date}: ${f.title}`, expected_impact: f.suggested_task.expected_impact ?? undefined }));
      return respond('', [call('propose_actions', { actions })]);
    }
    const p: any = has('propose_actions')?.content;
    return respond(`[test double] I proposed ${p?.proposed?.length ?? 0} task(s). They are waiting for your confirmation; nothing has been saved yet.`);
  }

  if (/sql|how many|count/.test(question)) {
    if (!has('run_sql')) return respond('', [call('run_sql', { query: 'SELECT external_registrations, confirmed_registrations, verified_external_visitors, marketing_spend_inr FROM asof_kpis', purpose: 'Headline counts at the dashboard date' })]);
    const r: any = has('run_sql')?.content;
    return respond(`[test double] ${r.columns.map((c: string, i: number) => `${c} = ${r.rows[0][i]}`).join(', ')} (as of ${r.as_of_date_used_by_asof_views}).`);
  }

  if (!has('get_kpi_snapshot')) return respond('', [call('get_kpi_snapshot', {}), call('get_campaign_performance', {})]);
  const k: any = has('get_kpi_snapshot')?.content;
  const c: any = has('get_campaign_performance')?.content;
  return respond(
    `[test double] As of ${k.as_of_date}: ${k.external_registrations.value} external registrations against a goal of ${k.external_registrations.goal}; verified external visitors ${k.verified_external_visitors.value ?? 'not observable yet'}; spend ₹${k.marketing.spend_inr}.\n\n| Campaign | Registered | Verified attendees |\n|---|---|---|\n${(c.campaigns as any[]).map((x) => `| ${x.campaign_name} | ${x.people.registered} | ${x.people.verified_attendees ?? '—'} |`).join('\n')}`,
  );
}
