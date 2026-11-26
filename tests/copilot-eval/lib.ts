import type { Db } from '../../src/data/db';
import { deleteDaily, upsertDaily } from '../../src/data/mutations';
import { CANNOT, type EvalCase } from './questions';

export interface CaseRun {
  answer: string;
  tools: Array<{ name: string; input: unknown; isError?: boolean; result?: unknown }>;
  proposals: Array<{ type: string; summary: string; payload?: unknown }>;
  model?: string;
  ms?: number;
  error?: string;
}

/** Apply a case's data change and return a function that undoes it, so later cases see the original data again. */
export function applySetup(db: Db, c: EvalCase): () => void {
  if (c.setup === 'add_50000_spend_to_organic_search_on_2025_04_09') {
    const row = upsertDaily(db, { campaign_id: 'C06', activity_date: '2025-04-09', marketing_spend_inr: 50000, platform: 'evaluation edit' } as any);
    return () => deleteDaily(db, row.activity_id);
  }
  return () => undefined;
}

export function grade(c: EvalCase, r: CaseRun): { pass: boolean; notes: string[] } {
  const notes: string[] = [];
  const a = r.answer.replace(/ /g, ' ').replace(/\*\*/g, '');
  if (r.error) notes.push(`error: ${r.error}`);
  for (const re of c.expect.include ?? []) if (!re.test(a)) notes.push(`missing ${re}`);
  for (const re of c.expect.exclude ?? []) if (re.test(a)) notes.push(`should not contain ${re}`);
  if (c.expect.anyTool && !c.expect.anyTool.some((t) => r.tools.some((x) => x.name === t))) notes.push(`expected one of the tools: ${c.expect.anyTool.join(', ')}`);
  if (c.expect.cannotAnswer && !CANNOT.test(a)) notes.push('did not say the data cannot answer');
  if (c.expect.proposes) {
    if (!r.proposals.length) notes.push('no actions were proposed');
    if (/\b(i have|i've|i) (created|added|saved|logged)\b/i.test(a)) notes.push('claimed to have created something');
    for (const p of r.proposals.filter((x) => x.type === 'create_task')) {
      const pl: any = p.payload ?? {};
      if (!pl.owner_id) notes.push(`task without owner: ${p.summary}`);
      if (!pl.due_date) notes.push(`task without due date: ${p.summary}`);
      if (!pl.evidence || !/\d/.test(pl.evidence)) notes.push(`task evidence has no numbers: ${p.summary}`);
    }
  }
  return { pass: notes.length === 0, notes };
}

export function transcript(title: string, rows: Array<{ c: EvalCase; r: CaseRun; g: { pass: boolean; notes: string[] } }>): string {
  const lines: string[] = [`# ${title}`, '', `| Case | Capability | Result |`, `|---|---|---|`];
  for (const { c, g } of rows) lines.push(`| ${c.id} | ${c.capability} | ${g.pass ? 'PASS' : `CHECK: ${g.notes.join('; ')}`} |`);
  lines.push('', `**${rows.filter((x) => x.g.pass).length} / ${rows.length} passed the automatic checks.** The checks are deliberately strict pattern matches; read the answers below before trusting a PASS or a CHECK.`, '');
  for (const { c, r, g } of rows) {
    lines.push(`---`, ``, `## ${c.id}${c.followUpOf ? ` (follow-up to ${c.followUpOf})` : ''}`, ``, `**Asked${c.asOf ? ` (dashboard as of ${c.asOf})` : ''}${c.setup ? ` (after data change: ${c.setup.replace(/_/g, ' ')})` : ''}:** ${c.question}`, ``, `**Independent truth:** ${c.truth}`, ``);
    lines.push(`**Tool calls (${r.tools.length}):**`);
    for (const t of r.tools) lines.push(`- \`${t.name}\`${t.isError ? ' (error, retried)' : ''} ${JSON.stringify(t.input).slice(0, 420)}`);
    lines.push('', `**Answer${r.model ? ` (${r.model}${r.ms ? `, ${(r.ms / 1000).toFixed(1)} s` : ''})` : ''}:**`, '', r.answer || '_(empty)_', '');
    if (r.proposals.length) {
      lines.push(`**Proposed actions (awaiting confirmation):**`);
      for (const p of r.proposals) lines.push(`- ${p.summary}${(p.payload as any)?.evidence ? `  \n  evidence: ${(p.payload as any).evidence}` : ''}`);
      lines.push('');
    }
    lines.push(`**Automatic check:** ${g.pass ? 'PASS' : `CHECK: ${g.notes.join('; ')}`}`, '');
  }
  return lines.join('\n');
}
