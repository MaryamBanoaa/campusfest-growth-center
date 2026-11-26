import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Trash2 } from 'lucide-react';
import { addDays } from '../data/metrics';
import { todayIso } from '../data/format';
import { TASK_PRIORITIES, TASK_STATUSES, createTask, deleteTask, listCampaigns, listTeam, updateTask, type TaskInput } from '../data/mutations';
import { useWorkspace } from '../state';
import { Button, Field, Modal, STATUS_LABEL } from './kit';

export type TaskDraft = Partial<TaskInput> & { task_id?: number; due_in_days?: number };

const EditorCtx = createContext<{ openTask: (draft: TaskDraft) => void } | null>(null);
export function useTaskEditor() {
  const c = useContext(EditorCtx);
  if (!c) throw new Error('TaskEditorProvider missing');
  return c;
}

export function TaskEditorProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState<TaskDraft | null>(null);
  const openTask = useCallback((d: TaskDraft) => setDraft({ ...d, due_date: d.due_date ?? (d.due_in_days != null ? addDays(todayIso(), d.due_in_days) : d.task_id ? d.due_date : addDays(todayIso(), 7)) }), []);
  const value = useMemo(() => ({ openTask }), [openTask]);
  return (
    <EditorCtx.Provider value={value}>
      {children}
      {draft && <TaskModal draft={draft} onClose={() => setDraft(null)} />}
    </EditorCtx.Provider>
  );
}

function TaskModal({ draft, onClose }: { draft: TaskDraft; onClose: () => void }) {
  const { db, mutate, toast, version } = useWorkspace();
  const [f, setF] = useState<TaskDraft>(draft);
  const [error, setError] = useState<string | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const team = useMemo(() => listTeam(db), [db, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const campaigns = useMemo(() => listCampaigns(db), [db, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bets = useMemo(() => db.all<{ bet_id: string; name: string }>('SELECT bet_id, name FROM bets ORDER BY sort_order'), [db, version]);
  const editing = f.task_id != null;
  const set = (patch: Partial<TaskDraft>) => setF((p) => ({ ...p, ...patch }));

  const save = () => {
    try {
      const input: TaskInput = {
        title: f.title ?? '',
        description: f.description ?? null,
        campaign_id: f.campaign_id || null,
        bet_id: f.bet_id || null,
        owner_id: f.owner_id || null,
        due_date: f.due_date || null,
        status: f.status ?? 'todo',
        priority: f.priority ?? 'medium',
        source: f.source,
        evidence: f.evidence ?? null,
        expected_impact: f.expected_impact ?? null,
      };
      mutate((d) => (editing ? updateTask(d, f.task_id as number, input) : createTask(d, input)));
      toast(editing ? 'Task updated' : 'Task created and added to Execution');
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={editing ? `Edit task #${f.task_id}` : 'New task'}
      subtitle={f.source === 'recommendation' ? 'Pre-filled from a recommendation. Edit anything before saving.' : f.source === 'copilot' ? 'Drafted by the copilot. Nothing is saved until you confirm.' : undefined}
      footer={
        <>
          {editing && (
            <Button
              variant="danger"
              icon={<Trash2 size={14} />}
              className="mr-auto"
              onClick={() => {
                if (!window.confirm('Delete this task?')) return;
                mutate((d) => deleteTask(d, f.task_id as number));
                toast('Task deleted');
                onClose();
              }}
            >
              Delete
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={save}>
            {editing ? 'Save changes' : 'Create task'}
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Title" className="col-span-2">
          <input autoFocus className="input" value={f.title ?? ''} onChange={(e) => set({ title: e.target.value })} placeholder="What needs to happen?" />
        </Field>
        <Field label="Description" className="col-span-2">
          <textarea className="input min-h-[64px]" value={f.description ?? ''} onChange={(e) => set({ description: e.target.value })} />
        </Field>
        <Field label="Owner">
          <select className="input" value={f.owner_id ?? ''} onChange={(e) => set({ owner_id: e.target.value || null })}>
            <option value="">Unassigned</option>
            {team.map((t) => (
              <option key={t.owner_id} value={t.owner_id}>
                {t.owner_name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Due date">
          <input type="date" className="input" value={f.due_date ?? ''} onChange={(e) => set({ due_date: e.target.value })} />
        </Field>
        <Field label="Priority">
          <select className="input" value={f.priority ?? 'medium'} onChange={(e) => set({ priority: e.target.value as any })}>
            {TASK_PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p[0].toUpperCase() + p.slice(1)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select className="input" value={f.status ?? 'todo'} onChange={(e) => set({ status: e.target.value as any })}>
            {TASK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Campaign">
          <select className="input" value={f.campaign_id ?? ''} onChange={(e) => set({ campaign_id: e.target.value || null })}>
            <option value="">None</option>
            {campaigns.map((c) => (
              <option key={c.campaign_id} value={c.campaign_id}>
                {c.campaign_id} · {c.campaign_name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Strategic bet">
          <select className="input" value={f.bet_id ?? ''} onChange={(e) => set({ bet_id: e.target.value || null })}>
            <option value="">None</option>
            {bets.map((b) => (
              <option key={b.bet_id} value={b.bet_id}>
                {b.bet_id} · {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Evidence (the data behind this task)" className="col-span-2">
          <textarea className="input min-h-[52px]" value={f.evidence ?? ''} onChange={(e) => set({ evidence: e.target.value })} placeholder="e.g. 88 registrations waitlisted, oldest for 79 days" />
        </Field>
        <Field label="Expected impact" className="col-span-2">
          <input className="input" value={f.expected_impact ?? ''} onChange={(e) => set({ expected_impact: e.target.value })} placeholder="e.g. ≈ +68 verified attendees" />
        </Field>
      </div>
      {error && <p className="mt-3 rounded-lg bg-critical-bg px-3 py-2 text-[12.5px] text-critical-text">{error}</p>}
    </Modal>
  );
}
