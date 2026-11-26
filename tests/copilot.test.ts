/**
 * Copilot plumbing: tool execution against the real database, the confirm-before-write rule, the agent loop,
 * and the provider wire formats (checked against stubbed provider responses, since no API key is used in tests).
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Db } from '../src/data/db';
import { seedAppData } from '../src/data/seed';
import { claimsProposals, runTurn } from '../src/copilot/agent';
import { applyAction, executeTool, type ProposedAction } from '../src/copilot/toolExec';
import { TOOL_SPECS } from '../src/copilot/toolSpecs';
import { buildSystemPrompt } from '../src/copilot/prompt';
import { buildContext } from '../src/copilot/context';
import { chatGemini, toContents, toGeminiSchema } from '../src/copilot/providers/gemini';
import { toMessages } from '../src/copilot/providers/anthropic';
import type { ChatMessage, ChatResponse, ToolCall } from '../src/copilot/types';
import { mockChat } from '../server/testing/mockProvider';
import { originalDb } from './helpers';

let db: Db;
const proposals: ProposedAction[] = [];
const ctx = () => ({ db, onProposal: (a: ProposedAction[]) => proposals.push(...a) });
const call = (name: string, input: Record<string, unknown> = {}): ToolCall => ({ id: `t-${name}`, name, input });
beforeAll(async () => {
  ({ db } = await originalDb());
  seedAppData(db);
});

describe('tools return the same numbers as the dashboard engine', () => {
  it('get_kpi_snapshot at the dashboard date', () => {
    const r: any = executeTool(ctx(), call('get_kpi_snapshot')).content;
    expect(r.verified_external_visitors).toMatchObject({ value: 2050, registered_attendees: 1925, walk_ins: 125, goal: 2200 });
    expect(r.external_registrations.by_current_status).toEqual({ confirmed: 2500, pending_interested: 29, waitlisted: 88, cancelled: 183 });
    expect(r.marketing.spend_inr).toBe(274000);
  });
  it('get_kpi_snapshot for an earlier date hides attendance and uses the launch plan', () => {
    const r: any = executeTool(ctx(), call('get_kpi_snapshot', { as_of_date: '2025-03-14' })).content;
    expect(r.external_registrations.value).toBe(1506);
    expect(r.verified_external_visitors.value).toBeNull();
    expect(r.marketing.budget_inr).toBe(240000);
    expect(r.projection.show_rate_basis).toBe('plan_implied');
    expect(db.getAsOf()).toBe('2025-04-20'); // the dashboard date is untouched
  });
  it('rejects a date outside the covered history with an explanation the model can relay', () => {
    const r = executeTool(ctx(), call('get_kpi_snapshot', { as_of_date: '2025-05-01' }));
    expect(r.isError).toBe(true);
    expect((r.content as any).error).toMatch(/outside the covered history window 2025-01-15 to 2025-04-20/);
  });
  it('run_sql is read-only and reports errors instead of throwing', () => {
    const ok: any = executeTool(ctx(), call('run_sql', { query: "SELECT COUNT(*) AS n FROM asof_visitors WHERE visitor_type = 'walk_in'" })).content;
    expect(ok.rows[0][0]).toBe(125);
    expect(executeTool(ctx(), call('run_sql', { query: 'DELETE FROM tasks' })).isError).toBe(true);
    expect(executeTool(ctx(), call('run_sql', { query: 'SELECT nope FROM nowhere' })).isError).toBe(true);
    expect(Number(db.scalar('SELECT COUNT(*) FROM tasks'))).toBeGreaterThan(0);
  });
  it('get_campaign_performance exposes rates as percentages and nulls before gates open', () => {
    const fin: any = executeTool(ctx(), call('get_campaign_performance', { campaign_id: 'c02' })).content;
    expect(fin.campaigns).toHaveLength(1);
    expect(fin.campaigns[0].rates_pct.show_rate_registered_to_attended).toBe(50);
    expect(fin.campaigns[0].cost_inr.per_verified_attendee).toBe(273.53);
    const pre: any = executeTool(ctx(), call('get_campaign_performance', { as_of_date: '2025-03-14', campaign_id: 'C02' })).content;
    expect(pre.campaigns[0].people.verified_attendees).toBeNull();
    expect(pre.campaigns[0].rates_pct.programme_download_rate).toBe(25.14);
  });
  it('get_plan applies a budget cap', () => {
    const base: any = executeTool(ctx(), call('get_plan', { include_bets: false })).content;
    const capped: any = executeTool(ctx(), call('get_plan', { budget_cap_inr: 600000, include_bets: false })).content;
    expect(base.totals.verified_attendees).toBe(10008);
    expect(capped.totals.verified_attendees).toBe(6386);
    expect(capped.channels.find((c: any) => c.channel.startsWith('Paid')).registrations).toBe(0);
    expect(capped.capped_vs_uncapped).toMatchObject({ uncapped_verified_attendees: 10008, capped_verified_attendees: 6386, attendees_lost: 3622 });
    expect(base.capped_vs_uncapped).toBeUndefined();
  });
});

describe('actions are proposed, never written, until approved', () => {
  it('propose_actions validates, writes nothing, and applyAction writes with an audit trail', () => {
    const before = Number(db.scalar('SELECT COUNT(*) FROM tasks'));
    proposals.length = 0;
    const res = executeTool(
      ctx(),
      call('propose_actions', {
        actions: [
          { type: 'create_task', title: 'Clear the waitlist backlog', owner_id: 't06', due_date: '2099-01-10', priority: 'high', evidence: 'As of 2025-04-20: 88 waitlisted, oldest 79 days' },
          { type: 'create_task', title: 'No evidence task', owner_id: 'T06', due_date: '2099-01-10' },
          { type: 'create_task', title: 'Bad owner', owner_id: 'T99', evidence: '88 waitlisted' },
          { type: 'log_decision', campaign_id: 'C02', decision: 'stop', evidence: '50.0% show rate, ₹274 per attendee', rationale: 'Low intent' },
          { type: 'set_campaign_status', campaign_id: 'C03', status: 'paused', rationale: 'Renegotiating creator deals' },
        ],
      }),
    );
    const out: any = res.content;
    expect(out.status).toBe('awaiting_user_confirmation');
    expect(out.proposed).toHaveLength(3);
    expect(out.rejected_as_invalid).toHaveLength(2);
    expect(Number(db.scalar('SELECT COUNT(*) FROM tasks'))).toBe(before); // nothing written yet
    expect(proposals.map((p) => p.type)).toEqual(['create_task', 'log_decision', 'set_campaign_status']);

    const created = applyAction(db, proposals[0]);
    expect(created.result).toMatch(/Created task #\d+/);
    const task = db.get<any>('SELECT * FROM tasks WHERE task_id = ?', [created.taskId]);
    expect(task).toMatchObject({ owner_id: 'T06', source: 'copilot', priority: 'high', due_date: '2099-01-10' });
    applyAction(db, proposals[1]);
    applyAction(db, proposals[2]);
    expect(db.scalar("SELECT decision FROM campaign_mgmt WHERE campaign_id = 'C02'")).toBe('stop');
    expect(db.scalar("SELECT status FROM campaign_mgmt WHERE campaign_id = 'C03'")).toBe('paused');
    expect(Number(db.scalar("SELECT COUNT(*) FROM change_log WHERE actor = 'copilot'"))).toBeGreaterThanOrEqual(3);
  });
});

describe('agent loop', () => {
  it('runs tools until the model answers and keeps the conversation valid', async () => {
    const send = async (messages: ChatMessage[]) => mockChat({ system: '', tools: TOOL_SPECS, messages });
    const { turn, messages } = await runTurn({ db, send, history: [], question: 'How are we doing?', route: '/overview', notes: [], signal: new AbortController().signal, onUpdate: () => undefined });
    expect(turn.status).toBe('done');
    expect(turn.steps.map((s) => s.call.name)).toEqual(['get_kpi_snapshot', 'get_campaign_performance']);
    expect(turn.answer).toContain('2800 external registrations');
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant']);
    expect((messages[0] as any).content).toContain('<workspace_context>');
  });
  it('keeps analysis written before a tool call and drops short progress notes', async () => {
    const analysis = `**Stop Paid Social.**\n\n| Campaign | Show rate |\n|---|---|\n| Paid Social | 50.0% |\n\n${'It took a third of the spend for under a fifth of the attendees. '.repeat(4)}`;
    const script: Array<Partial<ChatResponse>> = [
      { text: 'Let me look at the campaigns first.', toolCalls: [call('get_campaign_performance')] },
      { text: analysis, toolCalls: [call('list_tasks')] },
      { text: 'I proposed nothing further.', toolCalls: [] },
    ];
    let i = 0;
    const send = async () => ({ provider: 'gemini', model: 'stub', raw: { provider: 'gemini', payload: null }, stopReason: 'end', text: '', toolCalls: [], ...script[i++] }) as ChatResponse;
    const { turn } = await runTurn({ db, send, history: [], question: 'What should we stop?', route: '/decisions', notes: [], signal: new AbortController().signal, onUpdate: () => undefined });
    expect(turn.answer).toContain('**Stop Paid Social.**');
    expect(turn.answer).toContain('I proposed nothing further.');
    expect(turn.answer).not.toContain('Let me look at the campaigns first.');
  });
  it('asks once for propose_actions when the answer promises cards that were never proposed', async () => {
    const script: Array<Partial<ChatResponse>> = [
      { text: 'I have drafted the following actions. Please confirm these actions in the cards provided.', toolCalls: [] },
      { text: '', toolCalls: [call('propose_actions', { actions: [{ type: 'log_decision', campaign_id: 'C03', decision: 'stop', evidence: '50.0% show rate, ₹337 per attendee' }] })] },
      { text: 'I proposed one decision; it is waiting for your confirmation.', toolCalls: [] },
    ];
    let i = 0;
    const seen: ChatMessage[][] = [];
    const send = async (m: ChatMessage[]) => {
      seen.push([...m]);
      return { provider: 'gemini', model: 'stub', raw: { provider: 'gemini', payload: null }, stopReason: 'end', text: '', toolCalls: [], ...script[i++] } as ChatResponse;
    };
    const { turn } = await runTurn({ db, send, history: [], question: 'What should we stop? Draft it.', route: '/', notes: [], signal: new AbortController().signal, onUpdate: () => undefined });
    expect(String((seen[1].at(-1) as any).content)).toContain('[system check]');
    expect(turn.proposals).toHaveLength(1);
    expect(turn.answer).toBe('I proposed one decision; it is waiting for your confirmation.');
  });
  it('asks once to check the data when the first answer used no tools', async () => {
    const script: Array<Partial<ChatResponse>> = [
      { text: 'The data cannot answer that. Based on: asof_interactions.', toolCalls: [] },
      { text: '', toolCalls: [call('run_sql', { query: "SELECT COUNT(DISTINCT person_id) FROM asof_interactions WHERE event_type = 'nurture_email_sent'" })] },
      { text: '1,400 people were emailed; causality cannot be shown without a hold-out.', toolCalls: [] },
    ];
    let i = 0;
    const send = async () => ({ provider: 'gemini', model: 'stub', raw: { provider: 'gemini', payload: null }, stopReason: 'end', text: '', toolCalls: [], ...script[i++] }) as ChatResponse;
    const { turn, messages } = await runTurn({ db, send, history: [], question: 'Did the emails work?', route: '/', notes: [], signal: new AbortController().signal, onUpdate: () => undefined });
    expect(messages.some((m) => m.role === 'user' && m.content.includes('answered without querying'))).toBe(true);
    expect(turn.steps.map((s) => s.call.name)).toEqual(['run_sql']);
    expect(turn.answer).toBe('1,400 people were emailed; causality cannot be shown without a hold-out.');
  });
  it('shows a proposal once even if the model proposes it twice', async () => {
    const decision = { type: 'log_decision', campaign_id: 'C02', decision: 'stop', evidence: '₹273.53 per attendee' };
    const script: Array<Partial<ChatResponse>> = [
      { text: '', toolCalls: [call('propose_actions', { actions: [decision, decision] })] },
      { text: '', toolCalls: [{ id: 'second', name: 'propose_actions', input: { actions: [decision] } }] },
      { text: 'One decision is waiting for your confirmation.', toolCalls: [] },
    ];
    let i = 0;
    const send = async () => ({ provider: 'gemini', model: 'stub', raw: { provider: 'gemini', payload: null }, stopReason: 'end', text: '', toolCalls: [], ...script[i++] }) as ChatResponse;
    const { turn } = await runTurn({ db, send, history: [], question: 'Stop Paid Social', route: '/', notes: [], signal: new AbortController().signal, onUpdate: () => undefined });
    expect(turn.proposals).toHaveLength(1);
  });
  it('does not nag when no proposal is mentioned', () => {
    expect(claimsProposals('Paid Social showed up at 50.0%. I would stop it.')).toBe(false);
    expect(claimsProposals('Please confirm these actions in the cards provided.')).toBe(true);
    expect(claimsProposals('They are waiting for your confirmation.')).toBe(true);
    expect(claimsProposals('I have drafted the necessary tasks below. These actions are currently pending your approval.')).toBe(true);
    expect(claimsProposals('Task #6 already exists to restrict Paid Social.')).toBe(false);
  });
  it('closes dangling tool calls when the model call fails', async () => {
    let n = 0;
    const send = async () => {
      if (n++ === 0) return { provider: 'gemini', model: 'stub', raw: { provider: 'gemini', payload: null }, stopReason: 'tool_use', text: '', toolCalls: [call('get_findings')] } as ChatResponse;
      throw new Error('network down');
    };
    const { turn, messages } = await runTurn({ db, send, history: [], question: 'x', route: '/', notes: [], signal: new AbortController().signal, onUpdate: () => undefined });
    expect(turn.status).toBe('error');
    expect(messages[messages.length - 1].role).toBe('assistant');
    expect(messages.filter((m) => m.role === 'tool')).toHaveLength(1);
  });
});

describe('prompt and context', () => {
  it('system prompt is static (cacheable) and carries the data dictionary and the not-in-data list', () => {
    const a = buildSystemPrompt();
    expect(a).toBe(buildSystemPrompt());
    expect(a).not.toMatch(/2026-\d\d-\d\d/); // no dates baked in
    for (const s of ['asof_campaign_funnel', 'asof_visitors', 'Demographics of people', 'propose_actions', 'admitted AND verified']) expect(a).toContain(s);
  });
  it('context block reflects the live workspace', () => {
    const c = buildContext(db, '/campaigns/C02', ['the user APPROVED your proposal "x" (Created task #99)']);
    expect(c).toContain('dashboard as-of date: 2025-04-20');
    expect(c).toContain('C02 Paid Social [paid_social, owner T04');
    expect(c).toContain('T03 Meera Iyer');
    expect(c).toContain('Created task #99');
  });
});

describe('provider wire formats', () => {
  const convo: ChatMessage[] = [
    { role: 'user', content: 'q1' },
    { role: 'assistant', text: '', toolCalls: [{ id: 'abc', name: 'run_sql', input: { query: 'SELECT 1' } }], raw: { provider: 'gemini', payload: { role: 'model', parts: [{ functionCall: { name: 'run_sql', args: { query: 'SELECT 1' }, id: 'abc' }, thoughtSignature: 'SIG' }] } } },
    { role: 'tool', results: [{ id: 'abc', name: 'run_sql', content: { rows: [[1]] } }] },
    { role: 'assistant', text: 'One.', toolCalls: [], raw: { provider: 'gemini', payload: { role: 'model', parts: [{ text: 'One.' }] } } },
    { role: 'user', content: 'q2' },
  ];
  afterEach(() => vi.unstubAllGlobals());

  it('Gemini: replays the model turn verbatim (thought signature kept) and echoes the function-call id', () => {
    const c = toContents(convo);
    expect(c[1]).toEqual({ role: 'model', parts: [{ functionCall: { name: 'run_sql', args: { query: 'SELECT 1' }, id: 'abc' }, thoughtSignature: 'SIG' }] });
    expect(c[2]).toEqual({ role: 'user', parts: [{ functionResponse: { id: 'abc', name: 'run_sql', response: { rows: [[1]] } } }] });
  });
  it('Gemini: schema drops keywords the API rejects', () => {
    const s = toGeminiSchema(TOOL_SPECS.find((t) => t.name === 'propose_actions')!.parameters);
    expect(JSON.stringify(s)).not.toContain('additionalProperties');
    expect(s.properties.actions.items.properties.type.enum).toContain('create_task');
  });
  it('Gemini: parses a tool call, discovers a model on 404 and maps errors', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: any) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (url.includes('gemini-flash-latest')) return json(404, { error: { status: 'NOT_FOUND', message: 'model not found' } });
      if (url.includes('/models?')) return json(200, { models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-4-flash-preview', supportedGenerationMethods: ['generateContent'] }] });
      const body = JSON.parse(init.body);
      expect(body.systemInstruction.parts[0].text).toBe('SYS');
      expect(body.tools[0].functionDeclarations.find((f: any) => f.name === 'get_data_quality').parameters).toBeUndefined(); // no empty object schema
      expect(init.headers['x-goog-api-key']).toBe('KEY');
      return json(200, { candidates: [{ content: { role: 'model', parts: [{ text: 'hidden', thought: true }, { functionCall: { name: 'get_kpi_snapshot', args: { as_of_date: '2025-03-14' }, id: 'fc1' }, thoughtSignature: 'S2' }] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 } });
    });
    const res = await chatGemini({ provider: 'gemini', apiKey: 'KEY' }, { system: 'SYS', tools: TOOL_SPECS, messages: [{ role: 'user', content: 'hi' }] });
    expect(res.model).toBe('gemini-3.8-flash'); // newest stable general-purpose Flash, not lite / preview
    expect(res.toolCalls).toEqual([{ id: 'fc1', name: 'get_kpi_snapshot', input: { as_of_date: '2025-03-14' } }]);
    expect(res.text).toBe('');
    expect(res.stopReason).toBe('tool_use');
    expect((res.raw.payload as any).parts[1].thoughtSignature).toBe('S2');
    expect(calls.filter((c) => c.startsWith('POST'))).toHaveLength(2);

    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', message: 'quota' } }), { status: 429 }));
    await expect(chatGemini({ provider: 'gemini', apiKey: 'KEY', model: 'gemini-3.8-flash' }, { system: 'SYS', tools: TOOL_SPECS, messages: [{ role: 'user', content: 'hi' }] })).rejects.toMatchObject({ kind: 'rate_limit' });
  });
  it('Gemini: falls back past a busy default and a withdrawn model to one that works', async () => {
    const tried: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: any) => {
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
      if (url.includes('/models?')) return json(200, { models: ['gemini-2.5-flash', 'gemini-3-flash-preview', 'gemini-3.1-flash-lite'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) });
      const m = /models\/([^:]+):generateContent/.exec(url)![1];
      tried.push(m);
      if (m === 'gemini-flash-latest') return json(429, { error: { status: 'RESOURCE_EXHAUSTED', message: 'quota', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '0.5s' }] } });
      if (m === 'gemini-2.5-flash') return json(404, { error: { status: 'NOT_FOUND', message: 'no longer available to new users' } });
      return json(200, { candidates: [{ content: { role: 'model', parts: [{ text: 'OK' }] }, finishReason: 'STOP' }] });
    });
    const res = await chatGemini({ provider: 'gemini', apiKey: 'KEY2' }, { system: 'SYS', tools: TOOL_SPECS, messages: [{ role: 'user', content: 'hi' }] });
    expect(res.text).toBe('OK');
    expect(tried).toEqual(['gemini-flash-latest', 'gemini-flash-latest', 'gemini-2.5-flash', 'gemini-3-flash-preview']);
  });
  it('Claude: replays its own blocks verbatim, and turns another provider\'s tool exchange into plain text', () => {
    const own: ChatMessage[] = [
      { role: 'user', content: 'q' },
      { role: 'assistant', text: '', toolCalls: [{ id: 'toolu_1', name: 'run_sql', input: {} }], raw: { provider: 'anthropic', payload: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'tool_use', id: 'toolu_1', name: 'run_sql', input: {} }] } },
      { role: 'tool', results: [{ id: 'toolu_1', name: 'run_sql', content: { n: 1 }, isError: true }] },
    ];
    const m = toMessages(own);
    expect(m[1]).toEqual({ role: 'assistant', content: [{ type: 'thinking', thinking: '', signature: 'sig' }, { type: 'tool_use', id: 'toolu_1', name: 'run_sql', input: {} }] });
    expect(m[2]).toEqual({ role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '{"n":1}', is_error: true }] });
    const foreign = toMessages(convo);
    expect(typeof foreign[1].content).toBe('string');
    expect(foreign[1].content).toContain('run_sql');
    expect(foreign[2]).toMatchObject({ role: 'user' });
    expect(String(foreign[2].content)).toContain('[tool results]');
  });
});
