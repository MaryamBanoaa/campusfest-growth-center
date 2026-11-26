import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ArrowUp, Check, ChevronDown, ChevronRight, CircleAlert, Database, KeyRound, Loader2, Pencil, Plus, ShieldCheck, Sparkles, Square, X } from 'lucide-react';
import { useWorkspace } from '../state';
import { getSetting, setSetting } from '../data/schema';
import { fmtDate } from '../data/format';
import { Badge, Button, cx } from '../ui/kit';
import { useTaskEditor } from '../ui/TaskModal';
import { runTurn, type UiStep, type UiTurn } from './agent';
import { applyAction, type ProposedAction } from './toolExec';
import { clearLocalKey, loadLocalKey, resolveConnection, saveLocalKey, sendChat, setAccessCode, type Connection } from './transport';
import { PROVIDER_LABEL } from './providers/index';
import type { ChatMessage, ProviderId } from './types';

interface SavedChat {
  turns: UiTurn[];
  messages: ChatMessage[];
}
const CHAT_KEY = 'copilot_chat';

const SUGGESTIONS: Record<string, string[]> = {
  overview: [
    'Why did we miss the visitor goal, and what would have closed the gap?',
    'How did things stand on 14 March compared with today’s snapshot?',
    'Create tasks for the three most valuable fixes.',
  ],
  campaigns: ['Which campaign is underperforming most, and where exactly is its bottleneck?', 'Rank the campaigns by cost per verified attendee and explain the spread.', 'Did the nurture emails help? What can and can’t we conclude?'],
  decisions: ['Where should the next ₹50,000 go, and what should we stop?', 'Do you agree with the verdict on Paid Social? Give the strongest counter-argument.', 'What did the data already tell us about Paid Social on 14 March?'],
  plan: ['Stress-test the 2027 base plan: which assumption matters most?', 'If the budget is cut to ₹6 lakh, what should we drop first and what do we lose?', 'Which bet has the weakest evidence in our own data?'],
  execution: ['What are the three most important things to do this week?', 'Is anything important missing from the task list?', 'Which open tasks are tied to the biggest attendance upside?'],
  data: ['How many duplicate records were dropped, and from which tables?', 'How many people were admitted but are excluded from the visitor count, and why?', 'What was the weather on the event days?'],
};

export function CopilotPanel() {
  const { db, route, asOf, setCopilotOpen, pendingQuestion, clearPendingQuestion, persistSoon, mutate, toast, navigate } = useWorkspace();
  const { openTask } = useTaskEditor();
  const [conn, setConn] = useState<Connection | null>(null);
  const saved = useMemo(() => getSetting<SavedChat>(db, CHAT_KEY, { turns: [], messages: [] }), [db]);
  const [turns, setTurns] = useState<UiTurn[]>(() => saved.turns.map((t) => (t.status === 'running' ? { ...t, status: 'stopped', notice: 'Interrupted by a page reload.' } : t)));
  const messagesRef = useRef<ChatMessage[]>(saved.messages);
  const notesRef = useRef<string[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [showKeyForm, setShowKeyForm] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const page = route.split('/')[1] || 'overview';

  const refreshConn = useCallback(() => {
    resolveConnection().then(setConn);
  }, []);
  useEffect(refreshConn, [refreshConn]);

  const save = useCallback(
    (nextTurns: UiTurn[]) => {
      setSetting(db, CHAT_KEY, { turns: nextTurns.slice(-30), messages: messagesRef.current } satisfies SavedChat);
      persistSoon();
    },
    [db, persistSoon],
  );

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, busy]);

  const ask = useCallback(
    async (question: string) => {
      const q = question.trim();
      if (!q || busy || !conn || conn.mode === 'none') return;
      setBusy(true);
      setInput('');
      const controller = new AbortController();
      abortRef.current = controller;
      const notes = notesRef.current;
      notesRef.current = [];
      let live: UiTurn | null = null;
      const base = turns;
      const { turn, messages } = await runTurn({
        db,
        send: (messages, signal) => sendChat(conn, messages, signal),
        history: messagesRef.current,
        question: q,
        route,
        notes,
        signal: controller.signal,
        onUpdate: (t) => {
          live = t;
          setTurns([...base, t]);
        },
      });
      messagesRef.current = messages;
      const next = [...base, live ?? turn];
      setTurns(next);
      save(next);
      setBusy(false);
      abortRef.current = null;
    },
    [busy, conn, db, route, turns, save],
  );

  // A question sent from elsewhere in the app ("Ask copilot" buttons).
  useEffect(() => {
    if (pendingQuestion && conn && !busy) {
      const q = pendingQuestion.text;
      clearPendingQuestion();
      if (conn.mode === 'none') setInput(q);
      else void ask(q);
    }
  }, [pendingQuestion, conn, busy, ask, clearPendingQuestion]);

  const newChat = () => {
    abortRef.current?.abort();
    messagesRef.current = [];
    notesRef.current = [];
    setTurns([]);
    save([]);
  };

  const updateProposal = (turnId: string, actionId: string, patch: Partial<ProposedAction>) => {
    setTurns((prev) => {
      const next = prev.map((t) => (t.id === turnId ? { ...t, proposals: t.proposals.map((p) => (p.id === actionId ? { ...p, ...patch } : p)) } : t));
      save(next);
      return next;
    });
  };

  const approve = (turnId: string, action: ProposedAction) => {
    try {
      const out = mutate((d) => applyAction(d, action));
      updateProposal(turnId, action.id, { status: 'approved', result: out.result, taskId: out.taskId });
      notesRef.current.push(`the user APPROVED your proposal "${action.summary}" (${out.result})`);
      toast(`${out.result}. Saved to the workspace.`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      updateProposal(turnId, action.id, { status: 'failed', result: msg });
      notesRef.current.push(`applying your proposal "${action.summary}" FAILED: ${msg}`);
      toast(msg, 'error');
    }
  };
  const dismiss = (turnId: string, action: ProposedAction) => {
    updateProposal(turnId, action.id, { status: 'dismissed', result: 'Dismissed' });
    notesRef.current.push(`the user DISMISSED your proposal "${action.summary}"; nothing was saved for it`);
  };
  const approveAll = (turn: UiTurn) => turn.proposals.filter((p) => p.status === 'pending').forEach((p) => approve(turn.id, p));

  const connected = conn && conn.mode !== 'none';
  const isMock = conn?.provider === 'mock';

  return (
    <aside className="flex w-[430px] shrink-0 animate-slide-in flex-col border-l border-hair bg-white max-[1180px]:fixed max-[1180px]:inset-y-0 max-[1180px]:right-0 max-[1180px]:z-40 max-[1180px]:shadow-pop" aria-label="Growth Copilot">
      <header className="flex items-center gap-2 border-b border-hair px-3.5 py-2.5">
        <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-ink text-white">
          <Sparkles size={14} />
        </div>
        <div className="min-w-0 flex-1 leading-tight">
          <div className="text-[13.5px] font-semibold">Growth Copilot</div>
          <button className="block max-w-full truncate text-left text-[11px] text-ink-2 hover:text-ink" onClick={() => setShowKeyForm((s) => !s)} title="Connection settings">
            {!conn ? 'Connecting…' : conn.mode === 'none' ? 'Not connected to a model' : `${PROVIDER_LABEL[conn.provider ?? ''] ?? conn.provider} · ${conn.model} · ${conn.mode === 'server' ? 'server key' : 'your key, this browser'}`}
          </button>
        </div>
        <Button size="sm" variant="ghost" icon={<Plus size={13} />} onClick={newChat} title="Start a new conversation">
          New
        </Button>
        <button aria-label="Close copilot" className="rounded-md p-1 text-ink-2 hover:bg-[#eff0f2]" onClick={() => setCopilotOpen(false)}>
          <X size={16} />
        </button>
      </header>

      {isMock && <div className="border-b border-warn/40 bg-warn-bg px-3.5 py-1.5 text-[11.5px] font-medium text-warn-text">Test double active (COPILOT_PROVIDER=mock): scripted replies, not a language model.</div>}

      <div ref={scrollRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-3.5 py-3.5">
        {(showKeyForm || conn?.mode === 'none') && conn && <ConnectionCard conn={conn} onChanged={() => { refreshConn(); setShowKeyForm(false); }} onClose={conn.mode === 'none' ? undefined : () => setShowKeyForm(false)} />}

        {turns.length === 0 && (
          <div className="space-y-3">
            <div className="rounded-xl bg-[#f7f8f9] p-3 text-[12.5px] leading-snug text-ink-2">
              <p className="font-medium text-ink">An analyst that works on this workspace’s data.</p>
              <p className="mt-1">
                It queries the same database as the dashboards, as of <b className="text-ink">{fmtDate(asOf)}</b> unless you name another date. Open <i>Evidence</i> under any answer to see every query it ran. It can draft tasks and decisions, and nothing is saved until you
                approve.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-2">Try asking</div>
              {(SUGGESTIONS[page] ?? SUGGESTIONS.overview).map((s) => (
                <button key={s} disabled={!connected || busy} onClick={() => void ask(s)} className="block w-full rounded-lg border border-hair px-3 py-2 text-left text-[12.5px] leading-snug transition hover:border-brand-300 hover:bg-brand-50/40 disabled:opacity-50">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}

        {turns.map((t) => (
          <TurnView
            key={t.id}
            turn={t}
            onApprove={(a) => approve(t.id, a)}
            onDismiss={(a) => dismiss(t.id, a)}
            onApproveAll={() => approveAll(t)}
            onEdit={(a) => {
              // Editing hands the draft to the normal task form; saving there creates it.
              openTask({ ...a.payload, source: 'copilot' });
              dismiss(t.id, a);
            }}
            onOpenTask={() => navigate('/execution')}
          />
        ))}
      </div>

      <footer className="border-t border-hair p-3">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask(input);
          }}
          className="flex items-end gap-2 rounded-xl border border-hair bg-white p-1.5 focus-within:border-brand-400 focus-within:ring-2 focus-within:ring-brand-100"
        >
          <textarea
            aria-label="Ask the copilot"
            rows={1}
            value={input}
            disabled={!connected}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void ask(input);
              }
            }}
            placeholder={connected ? 'Ask about performance, a campaign or a date…' : 'Connect a model to start'}
            className="max-h-32 min-h-[34px] flex-1 resize-none bg-transparent px-2 py-1.5 text-[13px] outline-none placeholder:text-ink-3"
          />
          {busy ? (
            <button type="button" aria-label="Stop" onClick={() => abortRef.current?.abort()} className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-white">
              <Square size={12} fill="currentColor" />
            </button>
          ) : (
            <button type="submit" aria-label="Send" disabled={!connected || !input.trim()} className="flex h-8 w-8 items-center justify-center rounded-lg bg-brand-500 text-white transition hover:bg-brand-600 disabled:opacity-40">
              <ArrowUp size={15} />
            </button>
          )}
        </form>
        <p className="mt-1.5 flex items-center gap-1 text-[10.5px] text-ink-3">
          <ShieldCheck size={11} /> Grounded in workspace data as of {fmtDate(asOf)}. It can be wrong: check the evidence.
        </p>
      </footer>
    </aside>
  );
}

function TurnView({ turn, onApprove, onDismiss, onApproveAll, onEdit, onOpenTask }: { turn: UiTurn; onApprove: (a: ProposedAction) => void; onDismiss: (a: ProposedAction) => void; onApproveAll: () => void; onEdit: (a: ProposedAction) => void; onOpenTask: () => void }) {
  const [open, setOpen] = useState(false);
  const pending = turn.proposals.filter((p) => p.status === 'pending');
  const failedSteps = turn.steps.filter((s) => s.result?.isError).length;
  return (
    <div className="space-y-2">
      <div className="ml-8 rounded-2xl rounded-br-md bg-brand-500 px-3 py-2 text-[13px] leading-snug text-white">{turn.question}</div>

      {turn.steps.length > 0 && (
        <div className="rounded-lg border border-hair">
          <button className="flex w-full items-center gap-1.5 px-2.5 py-1.5 text-left text-[11.5px] font-medium text-ink-2 hover:text-ink" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <Database size={12} />
            Evidence: {turn.steps.length} tool call{turn.steps.length === 1 ? '' : 's'} on data as of {fmtDate(turn.asOf, false)}
            {failedSteps > 0 && <span className="text-warn-text"> · {failedSteps} retried</span>}
          </button>
          {open && (
            <div className="space-y-2 border-t border-hair p-2">
              {turn.steps.map((s, i) => (
                <StepView key={i} step={s} />
              ))}
            </div>
          )}
        </div>
      )}

      {turn.status === 'running' && (
        <div className="flex items-center gap-2 text-[12px] text-ink-2">
          <Loader2 size={13} className="animate-spin text-brand-500" /> {turn.activity ?? 'Working'}…
        </div>
      )}

      {turn.answer && (
        <div className={cx('md text-[13px] leading-relaxed text-ink', turn.status === 'running' && 'opacity-60')}>
          <ReactMarkdown remarkPlugins={[remarkGfm]}>{turn.answer}</ReactMarkdown>
        </div>
      )}

      {turn.notice && (
        <div className="flex items-start gap-1.5 rounded-lg bg-warn-bg px-2.5 py-1.5 text-[12px] text-warn-text">
          <CircleAlert size={13} className="mt-px shrink-0" /> {turn.notice}
        </div>
      )}
      {turn.error && (
        <div className="flex items-start gap-1.5 rounded-lg bg-critical-bg px-2.5 py-1.5 text-[12px] text-critical-text">
          <CircleAlert size={13} className="mt-px shrink-0" /> {turn.error}
        </div>
      )}

      {turn.proposals.length > 0 && (
        <div className="space-y-2 rounded-xl border border-brand-200 bg-brand-50/40 p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-[11.5px] font-semibold text-brand-700">Proposed actions · nothing is saved until you approve</div>
            {pending.length > 1 && (
              <Button size="sm" variant="primary" onClick={onApproveAll}>
                Approve all {pending.length}
              </Button>
            )}
          </div>
          {turn.proposals.map((a) => (
            <ProposalCard key={a.id} action={a} onApprove={() => onApprove(a)} onDismiss={() => onDismiss(a)} onEdit={() => onEdit(a)} onOpenTask={onOpenTask} />
          ))}
        </div>
      )}

      {turn.status !== 'running' && turn.model && (
        <div className="text-[10.5px] text-ink-3">
          {PROVIDER_LABEL[turn.provider ?? ''] ?? turn.provider} · {turn.model}
        </div>
      )}
    </div>
  );
}

function ProposalCard({ action: a, onApprove, onDismiss, onEdit, onOpenTask }: { action: ProposedAction; onApprove: () => void; onDismiss: () => void; onEdit: () => void; onOpenTask: () => void }) {
  const p = a.payload;
  const label = { create_task: 'New task', update_task: 'Update task', set_campaign_status: 'Campaign status', log_decision: 'Decision' }[a.type];
  return (
    <div className={cx('rounded-lg border bg-white p-2.5', a.status === 'approved' ? 'border-good/40' : a.status === 'failed' ? 'border-critical/40' : 'border-hair')}>
      <div className="mb-1 flex items-center gap-1.5">
        <Badge tone="brand">{label}</Badge>
        {a.status === 'approved' && (
          <Badge tone="good" icon={<Check size={11} />}>
            {a.result}
          </Badge>
        )}
        {a.status === 'dismissed' && <Badge>Dismissed</Badge>}
        {a.status === 'failed' && <Badge tone="critical">Failed</Badge>}
      </div>
      <div className="text-[12.5px] font-medium leading-snug">{a.type === 'create_task' ? p.title : a.summary}</div>
      {a.type === 'create_task' && (
        <dl className="mt-1.5 space-y-0.5 text-[11.5px] leading-snug text-ink-2">
          <div>
            <dt className="inline text-ink-3">Owner </dt>
            <dd className="inline text-ink">{p.owner_id ?? 'unassigned'}</dd>
            <dt className="ml-2 inline text-ink-3">Due </dt>
            <dd className="inline text-ink">{p.due_date ? fmtDate(p.due_date, false) : 'no date'}</dd>
            <dt className="ml-2 inline text-ink-3">Priority </dt>
            <dd className="inline text-ink">{p.priority}</dd>
            {p.campaign_id && (
              <>
                <dt className="ml-2 inline text-ink-3">Campaign </dt>
                <dd className="inline text-ink">{p.campaign_id}</dd>
              </>
            )}
          </div>
          {p.evidence && (
            <div>
              <dt className="inline text-ink-3">Evidence </dt>
              <dd className="inline">{p.evidence}</dd>
            </div>
          )}
          {p.expected_impact && (
            <div>
              <dt className="inline text-ink-3">Expected impact </dt>
              <dd className="inline">{p.expected_impact}</dd>
            </div>
          )}
        </dl>
      )}
      {a.type === 'log_decision' && p.evidence && <p className="mt-1 text-[11.5px] leading-snug text-ink-2">{p.evidence}</p>}
      {a.status === 'failed' && <p className="mt-1 text-[11.5px] text-critical-text">{a.result}</p>}
      {a.status === 'pending' && (
        <div className="mt-2 flex gap-1.5">
          <Button size="sm" variant="primary" icon={<Check size={12} />} onClick={onApprove}>
            Approve
          </Button>
          {a.type === 'create_task' && (
            <Button size="sm" icon={<Pencil size={12} />} onClick={onEdit}>
              Edit first
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      )}
      {a.status === 'approved' && a.taskId != null && (
        <button className="mt-1.5 text-[11.5px] font-medium text-brand-700 hover:underline" onClick={onOpenTask}>
          View in Execution →
        </button>
      )}
    </div>
  );
}

function StepView({ step }: { step: UiStep }) {
  const c = step.call;
  const r: any = step.result?.content;
  const isSql = c.name === 'run_sql';
  const args = Object.entries(c.input ?? {}).filter(([k]) => !(isSql && (k === 'query' || k === 'purpose')));
  return (
    <div className="rounded-md bg-[#f7f8f9] p-2 text-[11.5px]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-ink">
          {step.label} <span className="font-mono font-normal text-ink-3">{c.name}</span>
        </span>
        {step.result?.isError ? <Badge tone="warn">error, retried</Badge> : step.ms != null ? <span className="text-ink-3">{step.ms} ms</span> : <Loader2 size={11} className="animate-spin" />}
      </div>
      {isSql && typeof c.input?.purpose === 'string' && <div className="mt-0.5 text-ink-2">{c.input.purpose as string}</div>}
      {args.length > 0 && <div className="mt-0.5 font-mono text-[11px] text-ink-2">{args.map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`).join(' · ').slice(0, 300)}</div>}
      {isSql && <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-white p-1.5 font-mono text-[11px] leading-snug text-ink">{String(c.input?.query ?? '')}</pre>}
      {step.result &&
        (step.result.isError ? (
          <div className="mt-1 text-warn-text">{String(r?.error ?? 'Tool failed')}</div>
        ) : isSql && Array.isArray(r?.rows) ? (
          <div className="mt-1 max-h-44 overflow-auto rounded border border-hair bg-white">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  {(r.columns as string[]).map((col) => (
                    <th key={col} className="whitespace-nowrap border-b border-hair px-1.5 py-1 text-left font-mono text-[10.5px] font-semibold text-ink-2">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(r.rows as any[][]).slice(0, 12).map((row, i) => (
                  <tr key={i}>
                    {row.map((v, j) => (
                      <td key={j} className="whitespace-nowrap border-b border-hair2 px-1.5 py-0.5 font-mono text-[11px] tabular-nums">
                        {v == null ? '—' : String(v)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-1.5 py-1 text-[10.5px] text-ink-3">
              {r.row_count} row{r.row_count === 1 ? '' : 's'}
              {r.rows.length > 12 ? ' (first 12 shown)' : ''} · snapshot {r.as_of_date_used_by_asof_views}
            </div>
          </div>
        ) : (
          <details className="mt-1">
            <summary className="cursor-pointer text-ink-2 hover:text-ink">Result</summary>
            <pre className="mt-1 max-h-56 overflow-auto whitespace-pre-wrap rounded bg-white p-1.5 font-mono text-[10.5px] leading-snug text-ink-2">{JSON.stringify(r, null, 1).slice(0, 6000)}</pre>
          </details>
        ))}
    </div>
  );
}

function ConnectionCard({ conn, onChanged, onClose }: { conn: Connection; onChanged: () => void; onClose?: () => void }) {
  const existing = loadLocalKey();
  const [provider, setProvider] = useState<ProviderId>(existing?.provider ?? 'gemini');
  const [key, setKey] = useState('');
  const [model, setModel] = useState(existing?.model ?? '');
  const [code, setCode] = useState('');
  return (
    <div className="rounded-xl border border-hair bg-white p-3 text-[12.5px]">
      <div className="mb-1.5 flex items-center justify-between">
        <div className="flex items-center gap-1.5 font-semibold">
          <KeyRound size={14} /> Model connection
        </div>
        {onClose && (
          <button aria-label="Close" onClick={onClose} className="rounded p-0.5 text-ink-2 hover:bg-[#eff0f2]">
            <X size={14} />
          </button>
        )}
      </div>
      {conn.mode === 'server' ? (
        <>
          <p className="leading-snug text-ink-2">
            Connected through this app’s server ({PROVIDER_LABEL[conn.provider ?? ''] ?? conn.provider}, {conn.model}). The API key stays on the server; only your question and the query results it needs are sent to the model.
          </p>
          {conn.accessCodeRequired && (
            <div className="mt-2 flex gap-1.5">
              <input className="input" placeholder="Access code" value={code} onChange={(e) => setCode(e.target.value)} />
              <Button
                size="md"
                variant="primary"
                onClick={() => {
                  setAccessCode(code.trim());
                  onChanged();
                }}
              >
                Save
              </Button>
            </div>
          )}
        </>
      ) : (
        <>
          <p className="leading-snug text-ink-2">
            {conn.mode === 'none' ? 'No AI key is configured on the server, so the copilot is off. ' : 'Using a key saved in this browser. '}
            Paste your own key to use it from this browser: it is stored locally and sent only to the provider. A Gemini key from Google AI Studio is free.
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <label className="block">
              <span className="label">Provider</span>
              <select className="input" value={provider} onChange={(e) => setProvider(e.target.value as ProviderId)}>
                <option value="gemini">Gemini (Google AI Studio)</option>
                <option value="anthropic">Claude (Anthropic)</option>
              </select>
            </label>
            <label className="block">
              <span className="label">Model (optional)</span>
              <input className="input" value={model} onChange={(e) => setModel(e.target.value)} placeholder={provider === 'gemini' ? 'auto: newest Flash' : 'claude-opus-5-5'} />
            </label>
            <label className="col-span-2 block">
              <span className="label">API key</span>
              <input className="input font-mono" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={existing ? 'saved · paste a new key to replace it' : provider === 'gemini' ? 'AIza…' : 'sk-ant-…'} />
            </label>
          </div>
          <div className="mt-2 flex gap-1.5">
            <Button
              variant="primary"
              disabled={!key.trim() && !existing}
              onClick={() => {
                saveLocalKey({ provider, apiKey: key.trim() || (existing?.apiKey ?? ''), model: model.trim() || undefined });
                onChanged();
              }}
            >
              Save in this browser
            </Button>
            {existing && (
              <Button
                variant="ghost"
                onClick={() => {
                  clearLocalKey();
                  onChanged();
                }}
              >
                Forget key
              </Button>
            )}
          </div>
          <p className="mt-2 text-[11px] leading-snug text-ink-3">For a shared deployment set GEMINI_API_KEY or ANTHROPIC_API_KEY on the server instead (see the README); then nobody has to paste a key.</p>
        </>
      )}
    </div>
  );
}
