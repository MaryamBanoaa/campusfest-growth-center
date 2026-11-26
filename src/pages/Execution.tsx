import { useMemo, useState } from 'react';
import { CalendarDays, Check, SquareKanban, List, Play, Plus, Sparkles, UserPlus } from 'lucide-react';
import { useWorkspace } from '../state';
import { CAMPAIGN_STATUSES, TASK_STATUSES, addTeamMember, listCampaigns, listTasks, listTeam, updateCampaign, updateTask, type Task, type TaskStatus } from '../data/mutations';
import { addDays, diffDays } from '../data/metrics';
import { fmtDate, fmtInr, todayIso } from '../data/format';
import { Badge, Button, Card, Empty, Field, Meter, Modal, PriorityBadge, STATUS_LABEL, VerdictBadge, cx } from '../ui/kit';
import { useTaskEditor } from '../ui/TaskModal';

const SOURCE_LABEL: Record<string, string> = { copilot: 'From copilot', recommendation: 'From a recommendation', seed: 'Opening plan', manual: 'Manual' };

export function Execution() {
  const { db, version, mutate, toast, navigate, askCopilot } = useWorkspace();
  const { openTask } = useTaskEditor();
  const [view, setView] = useState<'board' | 'list'>('board');
  const [owner, setOwner] = useState('');
  const [campaign, setCampaign] = useState('');
  const [bet, setBet] = useState('');
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [addingMember, setAddingMember] = useState(false);
  const [dragId, setDragId] = useState<number | null>(null);
  const today = todayIso();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const all = useMemo(() => listTasks(db), [db, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const team = useMemo(() => listTeam(db), [db, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const campaigns = useMemo(() => listCampaigns(db), [db, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const bets = useMemo(() => db.all<{ bet_id: string; name: string }>('SELECT bet_id, name FROM bets ORDER BY sort_order'), [db, version]);

  const isOverdue = (t: Task) => t.status !== 'done' && !!t.due_date && t.due_date < today;
  const tasks = all.filter((t) => (!owner || t.owner_id === owner) && (!campaign || t.campaign_id === campaign) && (!bet || t.bet_id === bet) && (!onlyOverdue || isOverdue(t)));
  const open = all.filter((t) => t.status !== 'done');
  const overdue = all.filter(isOverdue);
  const dueWeek = open.filter((t) => t.due_date && t.due_date >= today && t.due_date <= addDays(today, 7));
  const done = all.filter((t) => t.status === 'done');
  const maxLoad = Math.max(1, ...team.map((m) => open.filter((t) => t.owner_id === m.owner_id).length));

  const move = (id: number, status: TaskStatus) => {
    mutate((d) => updateTask(d, id, { status }));
    toast(`Moved to ${STATUS_LABEL[status]}`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-[19px] font-semibold tracking-tight">Execution</h1>
          <p className="text-[12.5px] text-ink-2">Campaigns, tasks, owners and deadlines for the next edition. Tasks created from a finding or by the copilot keep the evidence that motivated them.</p>
        </div>
        <div className="flex gap-2">
          <Button icon={<Sparkles size={14} />} onClick={() => askCopilot('Look at the open and overdue tasks and at current performance. What are the three most important things for the team to do this week, and is anything important missing from the task list?')}>
            Ask copilot what matters this week
          </Button>
          <Button variant="primary" icon={<Plus size={14} />} onClick={() => openTask({})}>
            New task
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Open tasks" value={open.length} sub={`${all.filter((t) => t.status === 'in_progress').length} in progress · ${all.filter((t) => t.status === 'blocked').length} blocked`} />
        <Stat label="Overdue" value={overdue.length} sub={overdue.length ? `oldest due ${fmtDate([...overdue].sort((a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? ''))[0].due_date, false)}` : 'nothing overdue'} bad={overdue.length > 0} onClick={() => setOnlyOverdue((s) => !s)} />
        <Stat label="Due in the next 7 days" value={dueWeek.length} sub={`today is ${fmtDate(today)}`} />
        <Stat label="Completed" value={done.length} sub={`${all.length ? Math.round((done.length / all.length) * 100) : 0}% of all tasks`} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="flex overflow-hidden rounded-lg border border-hair bg-white">
          {(
            [
              ['board', 'Board', SquareKanban],
              ['list', 'List', List],
            ] as const
          ).map(([id, label, Icon]) => (
            <button key={id} onClick={() => setView(id)} className={cx('inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[12.5px] font-medium', view === id ? 'bg-brand-50 text-brand-700' : 'text-ink-2 hover:text-ink')}>
              <Icon size={13} /> {label}
            </button>
          ))}
        </div>
        <select aria-label="Filter by owner" className="input h-8 w-auto" value={owner} onChange={(e) => setOwner(e.target.value)}>
          <option value="">All owners</option>
          {team.map((m) => (
            <option key={m.owner_id} value={m.owner_id}>
              {m.owner_name}
            </option>
          ))}
        </select>
        <select aria-label="Filter by campaign" className="input h-8 w-auto" value={campaign} onChange={(e) => setCampaign(e.target.value)}>
          <option value="">All campaigns</option>
          {campaigns.map((c) => (
            <option key={c.campaign_id} value={c.campaign_id}>
              {c.campaign_name}
            </option>
          ))}
        </select>
        <select aria-label="Filter by bet" className="input h-8 w-auto" value={bet} onChange={(e) => setBet(e.target.value)}>
          <option value="">All bets</option>
          {bets.map((b) => (
            <option key={b.bet_id} value={b.bet_id}>
              {b.bet_id} · {b.name}
            </option>
          ))}
        </select>
        <button className={cx('chip', onlyOverdue && 'chip-active')} onClick={() => setOnlyOverdue((s) => !s)}>
          Overdue only
        </button>
        <span className="text-[12px] text-ink-2">
          {tasks.length} of {all.length} tasks
        </span>
      </div>

      {view === 'board' ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {TASK_STATUSES.map((s) => {
            const col = tasks.filter((t) => t.status === s);
            return (
              <div
                key={s}
                className={cx('rounded-xl border border-hair bg-[#f1f2f4]/70 p-2 transition', dragId != null && 'border-dashed border-brand-300')}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => {
                  if (dragId != null && all.find((t) => t.task_id === dragId)?.status !== s) move(dragId, s);
                  setDragId(null);
                }}
              >
                <div className="mb-2 flex items-center justify-between px-1.5 pt-1">
                  <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-2">{STATUS_LABEL[s]}</span>
                  <span className="rounded-full bg-white px-1.5 text-[11px] font-semibold text-ink-2">{col.length}</span>
                </div>
                <div className="space-y-2">
                  {col.map((t) => (
                    <TaskCard key={t.task_id} task={t} overdue={isOverdue(t)} today={today} onOpen={() => openTask({ ...t })} onMove={move} onDragStart={() => setDragId(t.task_id)} onDragEnd={() => setDragId(null)} />
                  ))}
                  {col.length === 0 && <p className="px-1.5 pb-2 text-[12px] text-ink-3">Drop a task here.</p>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <Card pad={false}>
          {tasks.length === 0 ? (
            <div className="p-4">
              <Empty title="No tasks match these filters" />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse">
                <thead>
                  <tr>
                    <th className="th">Task</th>
                    <th className="th">Status</th>
                    <th className="th">Owner</th>
                    <th className="th">Due</th>
                    <th className="th">Priority</th>
                    <th className="th">Campaign · bet</th>
                    <th className="th">Origin</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((t) => (
                    <tr key={t.task_id} className="cursor-pointer hover:bg-[#f7f8f9]" onClick={() => openTask({ ...t })}>
                      <td className="td min-w-[280px]">
                        <div className="font-medium leading-snug">{t.title}</div>
                        {t.evidence && <div className="mt-0.5 line-clamp-1 text-[11.5px] text-ink-3">Evidence: {t.evidence}</div>}
                      </td>
                      <td className="td" onClick={(e) => e.stopPropagation()}>
                        <select aria-label="Status" className="input h-7 w-[118px]" value={t.status} onChange={(e) => move(t.task_id, e.target.value as TaskStatus)}>
                          {TASK_STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {STATUS_LABEL[s]}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="td whitespace-nowrap">{t.owner_name ?? <span className="text-ink-3">Unassigned</span>}</td>
                      <td className={cx('td whitespace-nowrap tabular-nums', isOverdue(t) && 'font-semibold text-critical-text')}>
                        {fmtDate(t.due_date, false)}
                        {isOverdue(t) && ` · ${diffDays(today, t.due_date as string)}d late`}
                      </td>
                      <td className="td">
                        <PriorityBadge priority={t.priority} />
                      </td>
                      <td className="td whitespace-nowrap text-[12px] text-ink-2">{[t.campaign_name, t.bet_name].filter(Boolean).join(' · ') || '—'}</td>
                      <td className="td whitespace-nowrap text-[12px] text-ink-2">{SOURCE_LABEL[t.source] ?? t.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card
          title="Team and workload"
          subtitle="Open tasks per owner."
          actions={
            <Button size="sm" icon={<UserPlus size={13} />} onClick={() => setAddingMember(true)}>
              Add
            </Button>
          }
        >
          <ul className="space-y-2.5">
            {team.map((m) => {
              const mine = open.filter((t) => t.owner_id === m.owner_id);
              const late = mine.filter(isOverdue).length;
              return (
                <li key={m.owner_id}>
                  <button className="flex w-full items-baseline justify-between gap-2 text-left" onClick={() => setOwner(owner === m.owner_id ? '' : m.owner_id)}>
                    <span className={cx('text-[12.5px] font-medium', owner === m.owner_id && 'text-brand-700')}>
                      {m.owner_name} <span className="font-normal text-ink-3">{m.role ?? m.owner_id}</span>
                    </span>
                    <span className="text-[12px] tabular-nums text-ink-2">
                      {mine.length} open{late ? <span className="font-semibold text-critical-text"> · {late} late</span> : ''}
                    </span>
                  </button>
                  <div className="mt-1">
                    <Meter value={mine.length / maxLoad} tone={late ? 'critical' : 'brand'} height={5} />
                  </div>
                </li>
              );
            })}
            {open.some((t) => !t.owner_id) && <li className="text-[12px] text-warn-text">{open.filter((t) => !t.owner_id).length} open task(s) have no owner.</li>}
          </ul>
        </Card>

        <Card pad={false} className="lg:col-span-2" title="Campaign roster" subtitle="Status and ownership. Open a campaign to log daily activity or change its budget cap.">
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Campaign</th>
                  <th className="th">Status</th>
                  <th className="th">Owner</th>
                  <th className="th">Last decision</th>
                  <th className="th text-right">Budget cap</th>
                  <th className="th text-right">Open tasks</th>
                </tr>
              </thead>
              <tbody>
                {campaigns.map((c) => (
                  <tr key={c.campaign_id}>
                    <td className="td">
                      <button className="text-left font-medium hover:underline" onClick={() => navigate(`/campaigns/${c.campaign_id}`)}>
                        {c.campaign_name}
                      </button>
                      <div className="text-[11px] text-ink-3">
                        {c.campaign_id} · {c.channel ?? '—'}
                      </div>
                    </td>
                    <td className="td">
                      <select
                        aria-label={`Status of ${c.campaign_name}`}
                        className="input h-7 w-[112px]"
                        value={c.status}
                        onChange={(e) => {
                          mutate((d) => updateCampaign(d, c.campaign_id, { status: e.target.value }));
                          toast(`${c.campaign_name}: ${e.target.value}`);
                        }}
                      >
                        {CAMPAIGN_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s[0].toUpperCase() + s.slice(1)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="td">
                      <select
                        aria-label={`Owner of ${c.campaign_name}`}
                        className="input h-7 w-[140px]"
                        value={c.owner_id ?? ''}
                        onChange={(e) => {
                          mutate((d) => updateCampaign(d, c.campaign_id, { owner_id: e.target.value || null }));
                          toast(`${c.campaign_name}: owner updated`);
                        }}
                      >
                        <option value="">Unassigned</option>
                        {team.map((m) => (
                          <option key={m.owner_id} value={m.owner_id}>
                            {m.owner_name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="td">{c.decision ? <VerdictBadge verdict={c.decision} /> : <span className="text-[12px] text-ink-3">none logged</span>}</td>
                    <td className="td num">{c.budget_cap_inr == null ? <span className="text-ink-3">—</span> : fmtInr(c.budget_cap_inr)}</td>
                    <td className="td num">{open.filter((t) => t.campaign_id === c.campaign_id).length}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      <p className="text-[11.5px] text-ink-3">Tasks carry their own real-world dates (today is {fmtDate(today)}). The as-of control at the top only moves the campaign data snapshot.</p>

      {addingMember && <MemberModal onClose={() => setAddingMember(false)} />}
    </div>
  );
}

function TaskCard({ task: t, overdue, today, onOpen, onMove, onDragStart, onDragEnd }: { task: Task; overdue: boolean; today: string; onOpen: () => void; onMove: (id: number, s: TaskStatus) => void; onDragStart: () => void; onDragEnd: () => void }) {
  return (
    <article draggable onDragStart={onDragStart} onDragEnd={onDragEnd} onClick={onOpen} className="cursor-pointer rounded-lg border border-hair bg-white p-2.5 shadow-card transition hover:border-brand-300">
      <div className="mb-1.5 flex flex-wrap items-center gap-1">
        <PriorityBadge priority={t.priority} />
        {t.source === 'copilot' && (
          <Badge tone="brand" icon={<Sparkles size={10} />}>
            Copilot
          </Badge>
        )}
        {t.source === 'recommendation' && <Badge tone="brand">Recommendation</Badge>}
        {t.bet_id && <Badge>{t.bet_id}</Badge>}
      </div>
      <h4 className="text-[12.5px] font-medium leading-snug">{t.title}</h4>
      {t.campaign_name && <div className="mt-1 text-[11px] text-ink-3">{t.campaign_name}</div>}
      {t.expected_impact && <div className="mt-1 text-[11px] leading-snug text-good-text">{t.expected_impact}</div>}
      <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
        <span className="truncate text-ink-2">{t.owner_name ?? 'Unassigned'}</span>
        <span className={cx('inline-flex shrink-0 items-center gap-1 tabular-nums', overdue ? 'font-semibold text-critical-text' : 'text-ink-2')}>
          <CalendarDays size={11} />
          {t.due_date ? fmtDate(t.due_date, false) : 'no date'}
          {overdue && ` · ${diffDays(today, t.due_date as string)}d late`}
        </span>
      </div>
      {t.status !== 'done' && (
        <div className="mt-2 flex gap-1" onClick={(e) => e.stopPropagation()}>
          {t.status === 'todo' && (
            <Button size="sm" variant="ghost" icon={<Play size={11} />} onClick={() => onMove(t.task_id, 'in_progress')}>
              Start
            </Button>
          )}
          <Button size="sm" variant="ghost" icon={<Check size={11} />} onClick={() => onMove(t.task_id, 'done')}>
            Done
          </Button>
        </div>
      )}
    </article>
  );
}

function Stat({ label, value, sub, bad, onClick }: { label: string; value: number; sub: string; bad?: boolean; onClick?: () => void }) {
  return (
    <div className={cx('card p-3.5', onClick && 'cursor-pointer hover:border-brand-300')} onClick={onClick}>
      <div className="text-[11.5px] font-medium text-ink-2">{label}</div>
      <div className={cx('mt-0.5 text-[26px] font-semibold leading-none tracking-tight', bad && 'text-critical-text')}>{value}</div>
      <div className="mt-1.5 text-[11px] text-ink-3">{sub}</div>
    </div>
  );
}

function MemberModal({ onClose }: { onClose: () => void }) {
  const { mutate, toast } = useWorkspace();
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  return (
    <Modal
      open
      onClose={onClose}
      title="Add a team member"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              try {
                const m = mutate((d) => addTeamMember(d, name, role));
                toast(`${m.owner_name} added as ${m.owner_id}`);
                onClose();
              } catch (e) {
                toast(e instanceof Error ? e.message : String(e), 'error');
              }
            }}
          >
            Add member
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name">
          <input autoFocus className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Role">
          <input className="input" value={role} onChange={(e) => setRole(e.target.value)} placeholder="e.g. Partnerships lead" />
        </Field>
      </div>
    </Modal>
  );
}
