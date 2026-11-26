import { useMemo, useRef, useState } from 'react';
import { Download, Plus, RotateCcw, Trash2, Upload } from 'lucide-react';
import { useWorkspace } from '../state';
import { getDataQuality, getTargetVersions } from '../data/metrics';
import { EDITABLE_TABLES, addTargetVersion, deleteSourceRow, deleteTargetVersion, insertSourceRow, listChangeLog, tableColumns, updateSourceCell, updateTargetVersion } from '../data/mutations';
import { DATA_DICTIONARY, METRICS, NOT_IN_DATA } from '../data/catalog';
import { ORIGINAL_DATASET_URL, datasetState, downloadBlob } from '../data/store';
import { toCsv } from '../data/csv';
import type { ImportReport } from '../data/ingest';
import { fmtDate, fmtDateTime, fmtInr, fmtInt } from '../data/format';
import { Badge, Button, Card, Field, Modal, Tabs, cx } from '../ui/kit';

type Tab = 'source' | 'tables' | 'targets' | 'definitions' | 'log';
const BROWSABLE = ['campaign_daily', 'targets', 'campaigns', 'people', 'registrations', 'registration_history', 'checkins', 'interactions', 'event', 'team', 'tasks', 'decisions', 'bets', 'change_log'];
const PAGE = 50;

export function DataPage() {
  const [tab, setTab] = useState<Tab>('source');
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[19px] font-semibold tracking-tight">Data</h1>
        <p className="max-w-3xl text-[12.5px] text-ink-2">Where every number comes from: the source records, how they were cleaned, the metric definitions, and what the data cannot tell us. Any record can be edited here and every chart, verdict and copilot answer follows.</p>
      </div>
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'source', label: 'Source and quality' },
          { id: 'tables', label: 'Browse and edit records' },
          { id: 'targets', label: 'Targets and budget' },
          { id: 'definitions', label: 'Definitions and limits' },
          { id: 'log', label: 'Change log' },
        ]}
      />
      {tab === 'source' && <SourceTab />}
      {tab === 'tables' && <TablesTab />}
      {tab === 'targets' && <TargetsTab />}
      {tab === 'definitions' && <DefinitionsTab />}
      {tab === 'log' && <LogTab />}
    </div>
  );
}

function SourceTab() {
  const { db, version, toast, doReloadOriginal, doImportFiles, doFactoryReset } = useWorkspace();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const dq = useMemo(() => getDataQuality(db), [db, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const ds = useMemo(() => datasetState(db), [db, version]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const readme = useMemo(() => db.all<{ topic: string; description: string }>('SELECT topic, description FROM source_readme ORDER BY seq'), [db, version]);
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<ImportReport | null>(null);
  const totalDup = dq.tables.reduce((s, t) => s + t.exact_duplicates, 0);

  const run = async (fn: () => Promise<ImportReport>, okMsg: string) => {
    setBusy(true);
    try {
      const r = await fn();
      setReport(r);
      toast(okMsg);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card
        title="Dataset in this workspace"
        subtitle={
          <>
            {ds.kind === 'original' ? 'The original workbook supplied with the assignment, loaded byte-for-byte.' : `Imported: ${ds.file}.`} Loaded {fmtDateTime(ds.loaded_at || dq.imported_at)}.{' '}
            {dq.manual_edits > 0 ? (
              <b className="text-warn-text">
                {dq.manual_edits} manual edit{dq.manual_edits === 1 ? '' : 's'} have been applied on top (see Change log).
              </b>
            ) : (
              'No manual edits on the source records.'
            )}
          </>
        }
        actions={<Badge tone={ds.kind === 'original' && dq.manual_edits === 0 ? 'good' : 'warn'}>{ds.kind === 'original' ? (dq.manual_edits === 0 ? 'Original, untouched' : 'Original + edits') : 'Imported'}</Badge>}
      >
        <div className="flex flex-wrap gap-2">
          <a className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-hair bg-white px-3 text-[13px] font-medium hover:border-brand-300" href={ORIGINAL_DATASET_URL} download="Attendee Dataset.xlsx">
            <Download size={14} /> Download the original workbook
          </a>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.csv"
            multiple
            className="hidden"
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              if (!files.length) return;
              if (!window.confirm(`Replace the source records with ${files.map((f) => f.name).join(', ')}? Tasks, decisions and bets are kept. Sheets missing from the upload keep their current data.`)) return;
              void run(() => doImportFiles(files), 'Dataset imported. All analytics recalculated.');
            }}
          />
          <Button icon={<Upload size={14} />} disabled={busy} onClick={() => fileRef.current?.click()}>
            Import a changed dataset (.xlsx or .csv)
          </Button>
          <Button
            icon={<RotateCcw size={14} />}
            disabled={busy}
            onClick={() => {
              if (!window.confirm('Reload the original source records? Manual edits to source data are discarded. Tasks, decisions and bets are kept.')) return;
              void run(() => doReloadOriginal(), 'Original data restored. All analytics recalculated.');
            }}
          >
            Restore original data
          </Button>
          <Button icon={<Download size={14} />} onClick={() => downloadBlob('growth-center-workspace.sqlite', db.export(), 'application/x-sqlite3')}>
            Export workspace (.sqlite)
          </Button>
          <Button
            variant="danger"
            icon={<Trash2 size={14} />}
            onClick={() => {
              if (!window.confirm('Factory reset: delete EVERYTHING saved in this browser (including tasks and decisions) and start again from the original dataset?')) return;
              void doFactoryReset();
            }}
          >
            Factory reset
          </Button>
        </div>
        <p className="mt-2.5 text-[11.5px] leading-snug text-ink-3">
          An imported file must keep the source sheet names and column headers (Campaigns, Daily Marketing, People, Interest and Engagement, Registrations, Registration History, Check-ins, Targets, Event). A partial upload replaces only the sheets it
          contains. Everything is stored in this browser only: nothing is uploaded to a server.
        </p>
        {report && (
          <div className="mt-3 rounded-lg bg-brand-50/60 p-2.5 text-[12px]">
            <b>Last import:</b> {report.tables.map((t) => `${t.sheet} ${fmtInt(t.rowsKept)} rows${t.exactDuplicates ? ` (${t.exactDuplicates} duplicate${t.exactDuplicates === 1 ? '' : 's'} dropped)` : ''}`).join(' · ')}
            {report.warnings.length > 0 && <div className="mt-1 text-warn-text">{report.warnings.join(' ')}</div>}
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card pad={false} title="Import and de-duplication report" subtitle={`The dataset repeats some exact records after an import retry. One row per stable ID is kept: ${fmtInt(totalDup)} exact copies were dropped.`}>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full border-collapse">
              <thead>
                <tr>
                  <th className="th">Table</th>
                  <th className="th text-right">Rows read</th>
                  <th className="th text-right">Rows kept</th>
                  <th className="th text-right">Duplicates</th>
                  <th className="th text-right">Conflicts</th>
                  <th className="th text-right">Skipped</th>
                </tr>
              </thead>
              <tbody>
                {dq.tables.map((t) => (
                  <tr key={t.table_name}>
                    <td className="td whitespace-nowrap font-medium">{EDITABLE_TABLES[t.table_name]?.label ?? t.table_name[0].toUpperCase() + t.table_name.slice(1)}</td>
                    <td className="td num">{fmtInt(t.rows_read)}</td>
                    <td className="td num">{fmtInt(t.rows_kept)}</td>
                    <td className={cx('td num', t.exact_duplicates > 0 && 'font-semibold')}>{fmtInt(t.exact_duplicates)}</td>
                    <td className={cx('td num', t.conflicting_duplicates > 0 && 'font-semibold text-critical-text')}>{fmtInt(t.conflicting_duplicates)}</td>
                    <td className="td num">{fmtInt(t.rows_skipped)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="px-4 py-2.5 text-[11px] leading-snug text-ink-3">
            A conflict is the same ID arriving with different content; the last copy wins and it is flagged. Duplicate IDs: {dq.duplicates.slice(0, 8).map((d) => d.record_id).join(', ')}
            {dq.duplicates.length > 8 ? ` and ${dq.duplicates.length - 8} more` : ''}.
          </p>
        </Card>

        <Card title="Counting rules applied" subtitle="Straight from the dataset’s own read-me.">
          <ul className="space-y-2 text-[12.5px] leading-snug">
            <li>
              <b>Who counts.</b> Goals apply to distinct external people.{' '}
              {dq.people_by_type.map((p) => `${fmtInt(p.people)} ${p.person_type} (${p.first_touch_source.replace(/_/g, ' ')})`).join(' · ')}.
            </li>
            <li>
              <b>Attendance.</b> Only admitted + verified check-ins count, once per person. Denied and pending scans, and staff, internal and test identities, are excluded.
            </li>
            <li>
              <b>Point in time.</b> Every snapshot uses records up to the end of the selected day in Asia/Kolkata and the latest status version effective by then.
            </li>
            <li>
              <b>Spend.</b> Net ledger amount; {dq.negative_spend_rows.length} negative row{dq.negative_spend_rows.length === 1 ? '' : 's'} are vendor credits ({dq.negative_spend_rows.map((r) => `${fmtInr(r.marketing_spend_inr)} on ${fmtDate(r.activity_date, false)}`).join(', ')}).
            </li>
            <li>
              <b>Names are labels.</b> {dq.shared_names} name{dq.shared_names === 1 ? ' is' : 's are'} shared by more than one person; joins always use stable IDs.
            </li>
            <li>
              <b>Integrity.</b> {dq.orphan_registrations} registrations and {dq.orphan_checkins} check-ins reference a person who is not in the people table.
            </li>
          </ul>
        </Card>
      </div>

      <Card title="The dataset’s own guidance" subtitle="Reproduced verbatim from the “Read me” sheet.">
        <ul className="space-y-1.5 text-[12.5px] leading-snug text-ink-2">
          {readme.map((r, i) => (
            <li key={i}>
              <b className="text-ink">{r.topic}:</b> {r.description}
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

function TablesTab() {
  const { db, version, mutate, toast } = useWorkspace();
  const [table, setTable] = useState('campaign_daily');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [edit, setEdit] = useState<{ pk: string | number; col: string; value: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const spec = EDITABLE_TABLES[table];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cols = useMemo(() => tableColumns(db, table), [db, table, version]);
  const { rows, total } = useMemo(() => {
    const textCols = cols.map((c) => c.name);
    const where = q.trim() ? `WHERE ${textCols.map((c) => `CAST(${c} AS TEXT) LIKE ?`).join(' OR ')}` : '';
    const params = q.trim() ? textCols.map(() => `%${q.trim()}%`) : [];
    const order = cols.find((c) => c.pk)?.name ?? 'rowid';
    return {
      rows: db.all(`SELECT * FROM ${table} ${where} ORDER BY ${order} LIMIT ${PAGE} OFFSET ${page * PAGE}`, params),
      total: Number(db.scalar(`SELECT COUNT(*) FROM ${table} ${where}`, params) ?? 0),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, table, q, page, cols, version]);

  const commit = () => {
    if (!edit || !spec) return;
    try {
      mutate((d) => updateSourceCell(d, table, edit.pk, edit.col, edit.value));
      toast('Record updated. All analytics recalculated.');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
    setEdit(null);
  };

  return (
    <Card
      pad={false}
      title="Records"
      subtitle={spec ? 'Click any cell to edit it. Stable IDs are read-only. Edits are logged and can be undone with “Restore original data”.' : 'This table is managed elsewhere in the tool and is read-only here.'}
      actions={
        <>
          <Button size="sm" icon={<Download size={13} />} onClick={() => downloadBlob(`${table}.csv`, toCsv(cols.map((c) => c.name), db.all(`SELECT * FROM ${table}`)), 'text/csv')}>
            CSV
          </Button>
          {spec && (
            <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => setAdding(true)}>
              Add row
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-2 px-4 pt-3">
        <select
          aria-label="Table"
          className="input h-8 w-auto"
          value={table}
          onChange={(e) => {
            setTable(e.target.value);
            setPage(0);
            setQ('');
          }}
        >
          {BROWSABLE.map((t) => (
            <option key={t} value={t}>
              {EDITABLE_TABLES[t]?.label ?? t} {EDITABLE_TABLES[t] ? '' : '(read-only)'}
            </option>
          ))}
        </select>
        <input
          className="input h-8 w-64"
          placeholder="Search every column…"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(0);
          }}
        />
        <span className="text-[12px] text-ink-2">
          {fmtInt(total)} row{total === 1 ? '' : 's'} · showing {total === 0 ? 0 : page * PAGE + 1}–{Math.min(total, (page + 1) * PAGE)}
        </span>
        <div className="ml-auto flex gap-1">
          <Button size="sm" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Button>
          <Button size="sm" disabled={(page + 1) * PAGE >= total} onClick={() => setPage((p) => p + 1)}>
            Next
          </Button>
        </div>
      </div>
      <div className="mt-3 max-h-[62vh] overflow-auto">
        <table className="w-full border-collapse">
          <thead className="sticky top-0 z-10 bg-white">
            <tr>
              {cols.map((c) => (
                <th key={c.name} className={cx('th', c.type.includes('INT') && !c.pk && 'text-right')}>
                  {c.name}
                </th>
              ))}
              {spec && <th className="th" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const pk = spec ? r[spec.pk] : null;
              return (
                <tr key={String(pk ?? JSON.stringify(r))} className="hover:bg-[#fafafa]">
                  {cols.map((c) => {
                    const editing = spec && edit && edit.pk === pk && edit.col === c.name;
                    const canEdit = !!spec && !c.pk;
                    return (
                      <td
                        key={c.name}
                        className={cx('td max-w-[340px] truncate', c.type.includes('INT') && !c.pk && 'num', canEdit && 'cursor-text hover:bg-brand-50/50')}
                        title={r[c.name] == null ? '' : String(r[c.name])}
                        onClick={() => canEdit && !editing && setEdit({ pk: pk as string, col: c.name, value: r[c.name] == null ? '' : String(r[c.name]) })}
                      >
                        {editing ? (
                          <input
                            autoFocus
                            className="input h-7 min-w-[90px]"
                            value={edit!.value}
                            onChange={(e) => setEdit({ ...edit!, value: e.target.value })}
                            onBlur={commit}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') commit();
                              if (e.key === 'Escape') setEdit(null);
                            }}
                          />
                        ) : r[c.name] == null ? (
                          <span className="text-ink-3">—</span>
                        ) : (
                          String(r[c.name])
                        )}
                      </td>
                    );
                  })}
                  {spec && (
                    <td className="td text-right">
                      <button
                        className="rounded p-1 text-ink-3 hover:bg-critical-bg hover:text-critical-text"
                        aria-label="Delete row"
                        onClick={() => {
                          if (!window.confirm(`Delete ${spec.pk} ${pk}?`)) return;
                          mutate((d) => deleteSourceRow(d, table, pk as string));
                          toast('Record deleted. All analytics recalculated.');
                        }}
                      >
                        <Trash2 size={13} />
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td className="td text-ink-2" colSpan={cols.length + 1}>
                  No rows match.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {adding && spec && <AddRowModal table={table} cols={cols} onClose={() => setAdding(false)} />}
    </Card>
  );
}

function AddRowModal({ table, cols, onClose }: { table: string; cols: Array<{ name: string; type: string; pk: boolean }>; onClose: () => void }) {
  const { mutate, toast } = useWorkspace();
  const spec = EDITABLE_TABLES[table];
  const fields = cols.filter((c) => !(c.pk && c.name === 'target_id') && c.name !== 'origin');
  const [v, setV] = useState<Record<string, string>>({});
  return (
    <Modal
      open
      wide
      onClose={onClose}
      title={`Add a row to ${spec.label}`}
      subtitle="Timestamps are IST wall-clock text: YYYY-MM-DD HH:MM:SS (dates: YYYY-MM-DD)."
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              try {
                mutate((d) => insertSourceRow(d, table, v));
                toast('Record added. All analytics recalculated.');
                onClose();
              } catch (e) {
                toast(e instanceof Error ? e.message : String(e), 'error');
              }
            }}
          >
            Add row
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        {fields.map((c) => (
          <Field key={c.name} label={`${c.name}${c.pk ? ' (stable ID)' : ''}`}>
            <input className="input" value={v[c.name] ?? ''} onChange={(e) => setV({ ...v, [c.name]: e.target.value })} inputMode={c.type.includes('INT') ? 'numeric' : undefined} />
          </Field>
        ))}
      </div>
    </Modal>
  );
}

function TargetsTab() {
  const { db, version, mutate, toast } = useWorkspace();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const versions = useMemo(() => getTargetVersions(db), [db, version]);
  const [edit, setEdit] = useState<any | null>(null);
  const blank = { effective_at: '', target_version: '', identified_external_people_goal: '', registration_goal: '', unique_external_visitors_goal: '', marketing_budget_inr: '' };
  return (
    <Card
      pad={false}
      title="Target and budget versions"
      subtitle="Targets are versioned. A snapshot uses the version in force on its date, so changing a target never rewrites history before its effective date."
      actions={
        <Button size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => setEdit({ ...blank })}>
          New version
        </Button>
      }
    >
      <div className="mt-3 overflow-x-auto">
        <table className="w-full border-collapse">
          <thead>
            <tr>
              <th className="th">Effective from</th>
              <th className="th">Version</th>
              <th className="th text-right">Identified people goal</th>
              <th className="th text-right">Registration goal</th>
              <th className="th text-right">Visitor goal</th>
              <th className="th text-right">Marketing budget</th>
              <th className="th text-right">Implied show rate</th>
              <th className="th" />
            </tr>
          </thead>
          <tbody>
            {versions.map((t) => (
              <tr key={t.target_id}>
                <td className="td whitespace-nowrap">{fmtDateTime(t.effective_at)}</td>
                <td className="td font-medium">{t.target_version}</td>
                <td className="td num">{fmtInt(t.identified_external_people_goal)}</td>
                <td className="td num">{fmtInt(t.registration_goal)}</td>
                <td className="td num">{fmtInt(t.unique_external_visitors_goal)}</td>
                <td className="td num">{fmtInr(t.marketing_budget_inr)}</td>
                <td className="td num text-ink-2">{t.registration_goal && t.unique_external_visitors_goal ? `${((t.unique_external_visitors_goal / t.registration_goal) * 100).toFixed(1)}%` : '—'}</td>
                <td className="td whitespace-nowrap text-right">
                  <Button size="sm" variant="ghost" onClick={() => setEdit({ ...t, effective_at: t.effective_at.slice(0, 10) })}>
                    Edit
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      if (!window.confirm('Delete this target version?')) return;
                      try {
                        mutate((d) => deleteTargetVersion(d, t.target_id));
                        toast('Target version deleted');
                      } catch (e) {
                        toast(e instanceof Error ? e.message : String(e), 'error');
                      }
                    }}
                  >
                    Delete
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {edit && (
        <Modal
          open
          onClose={() => setEdit(null)}
          title={edit.target_id ? 'Edit target version' : 'New target version'}
          subtitle="Takes effect at 09:00 IST on the chosen date."
          footer={
            <>
              <Button variant="ghost" onClick={() => setEdit(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={() => {
                  try {
                    mutate((d) => (edit.target_id ? updateTargetVersion(d, edit.target_id, edit) : addTargetVersion(d, edit)));
                    toast('Targets saved. Every goal comparison recalculated.');
                    setEdit(null);
                  } catch (e) {
                    toast(e instanceof Error ? e.message : String(e), 'error');
                  }
                }}
              >
                Save
              </Button>
            </>
          }
        >
          <div className="grid grid-cols-2 gap-3">
            <Field label="Effective from">
              <input type="date" className="input" value={edit.effective_at} onChange={(e) => setEdit({ ...edit, effective_at: e.target.value })} />
            </Field>
            <Field label="Version label">
              <input className="input" value={edit.target_version ?? ''} onChange={(e) => setEdit({ ...edit, target_version: e.target.value })} placeholder="e.g. Budget cut plan" />
            </Field>
            {(
              [
                ['identified_external_people_goal', 'Identified people goal'],
                ['registration_goal', 'Registration goal'],
                ['unique_external_visitors_goal', 'Visitor goal'],
                ['marketing_budget_inr', 'Marketing budget (₹)'],
              ] as const
            ).map(([k, l]) => (
              <Field key={k} label={l}>
                <input className="input" inputMode="numeric" value={edit[k] ?? ''} onChange={(e) => setEdit({ ...edit, [k]: e.target.value.replace(/[^\d]/g, '') })} />
              </Field>
            ))}
          </div>
        </Modal>
      )}
    </Card>
  );
}

function DefinitionsTab() {
  return (
    <div className="space-y-4">
      <Card pad={false} title="Metric definitions" subtitle="The same definitions are given to the copilot, so the dashboard and the AI use one vocabulary.">
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th">Metric</th>
                <th className="th">Definition</th>
                <th className="th">How it is computed</th>
                <th className="th">Watch out for</th>
              </tr>
            </thead>
            <tbody>
              {METRICS.map((m) => (
                <tr key={m.id}>
                  <td className="td whitespace-nowrap align-top font-medium">{m.name}</td>
                  <td className="td min-w-[260px] align-top leading-snug">{m.definition}</td>
                  <td className="td min-w-[220px] align-top">
                    <code className="font-mono text-[11.5px] text-ink-2">{m.formula}</code>
                  </td>
                  <td className="td min-w-[240px] align-top leading-snug text-ink-2">{m.caveat ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="What this data cannot answer" subtitle="The copilot is told to say so, rather than guess, when a question depends on any of these.">
        <ul className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-[12.5px] leading-snug md:grid-cols-2">
          {NOT_IN_DATA.map((n) => (
            <li key={n} className="flex gap-1.5">
              <span className="text-ink-3">×</span> {n}
            </li>
          ))}
        </ul>
      </Card>
      <Card pad={false} title="Tables and views" subtitle="as-of views apply the selected date; source tables hold every record; app tables are what the team creates in this tool.">
        <div className="mt-3 overflow-x-auto">
          <table className="w-full border-collapse">
            <thead>
              <tr>
                <th className="th">Name</th>
                <th className="th">Kind</th>
                <th className="th">What it holds</th>
                <th className="th">Columns</th>
              </tr>
            </thead>
            <tbody>
              {DATA_DICTIONARY.map((t) => (
                <tr key={t.name}>
                  <td className="td whitespace-nowrap align-top font-mono text-[12px]">{t.name}</td>
                  <td className="td whitespace-nowrap align-top">
                    <Badge tone={t.kind === 'as-of view' ? 'brand' : t.kind === 'app table' ? 'warn' : 'neutral'}>{t.kind}</Badge>
                  </td>
                  <td className="td min-w-[260px] align-top leading-snug">{t.description}</td>
                  <td className="td min-w-[320px] align-top font-mono text-[11px] leading-snug text-ink-2">{t.columns}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

function LogTab() {
  const { db, version } = useWorkspace();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const log = useMemo(() => listChangeLog(db, 300), [db, version]);
  return (
    <Card pad={false} title="Change log" subtitle="Every change made in this tool, by a person or by the copilot after confirmation.">
      {log.length === 0 ? (
        <p className="px-4 pb-4 pt-3 text-[12.5px] text-ink-2">No changes yet.</p>
      ) : (
        <div className="mt-3 max-h-[66vh] overflow-auto">
          <table className="w-full border-collapse">
            <thead className="sticky top-0 bg-white">
              <tr>
                <th className="th">When (IST)</th>
                <th className="th">By</th>
                <th className="th">What</th>
                <th className="th">Record</th>
                <th className="th">Detail</th>
              </tr>
            </thead>
            <tbody>
              {log.map((l) => (
                <tr key={l.id}>
                  <td className="td whitespace-nowrap text-ink-2">{fmtDateTime(l.at)}</td>
                  <td className="td">
                    <Badge tone={l.actor === 'copilot' ? 'brand' : 'neutral'}>{l.actor}</Badge>
                  </td>
                  <td className="td whitespace-nowrap">
                    {l.action} {l.entity.replace(/_/g, ' ')}
                  </td>
                  <td className="td whitespace-nowrap font-mono text-[11.5px]">{l.entity_id}</td>
                  <td className="td max-w-[520px] truncate font-mono text-[11.5px] text-ink-2" title={l.detail}>
                    {l.detail}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
