/**
 * Copilot evaluation through the app's REAL agent loop and provider adapters.
 *
 *   GEMINI_API_KEY=... npm run eval:copilot          (or ANTHROPIC_API_KEY=...)
 *   npm run eval:copilot -- Q02 Q07                  (only some cases)
 *
 * Loads the original workbook into an in-memory database, asks each question in tests/copilot-eval/questions.ts,
 * executes the model's tool calls with the same executors the browser uses, grades the answers against
 * independently computed truth, and writes a transcript to tests/copilot-eval/out/.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { originalDb } from '../helpers';
import { seedAppData } from '../../src/data/seed';
import { runTurn } from '../../src/copilot/agent';
import { applyAction } from '../../src/copilot/toolExec';
import { buildSystemPrompt } from '../../src/copilot/prompt';
import { TOOL_SPECS } from '../../src/copilot/toolSpecs';
import { runChat } from '../../src/copilot/providers/index';
import type { ChatMessage } from '../../src/copilot/types';
import { serverConfig } from '../../server/copilot';
import { mockChat } from '../../server/testing/mockProvider';
import { CASES } from './questions';
import { applySetup, grade, transcript, type CaseRun } from './lib';

try {
  (process as any).loadEnvFile?.(fileURLToPath(new URL('../../.env', import.meta.url)));
} catch {
  /* no .env */
}
const cfg = serverConfig();
if (!cfg) {
  console.error('No AI key found. Set GEMINI_API_KEY or ANTHROPIC_API_KEY (see .env.example), then run this again.');
  process.exit(2);
}
const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
const cases = CASES.filter((c) => !only.length || only.some((o) => c.id.startsWith(o)));
const system = buildSystemPrompt();
// Free-tier keys allow only a few requests a minute, so space the model calls out (override with EVAL_MIN_INTERVAL_MS).
const minInterval = Number(process.env.EVAL_MIN_INTERVAL_MS ?? (cfg.provider === 'gemini' && !cfg.mock ? 13000 : 0));
let lastCall = 0;
const send = async (messages: ChatMessage[]) => {
  if (cfg.mock) return mockChat({ system, tools: TOOL_SPECS, messages });
  const wait = lastCall + minInterval - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCall = Date.now();
  return runChat(cfg, { system, tools: TOOL_SPECS, messages });
};

const { db } = await originalDb();
seedAppData(db);
const histories = new Map<string, ChatMessage[]>();
const rows: Array<{ c: (typeof CASES)[number]; r: CaseRun; g: ReturnType<typeof grade> }> = [];

for (const c of cases) {
  db.setAsOf(c.asOf ?? '2025-04-20');
  const undo = applySetup(db, c);
  const history = c.followUpOf ? (histories.get(c.followUpOf) ?? []) : [];
  const notes: string[] = [];
  const t0 = Date.now();
  process.stdout.write(`${c.id} … `);
  const { turn, messages } = await runTurn({ db, send, history, question: c.question, route: '/overview', notes, signal: new AbortController().signal, onUpdate: () => undefined });
  // A follow-up case continues after the user approved the proposals, exactly as the UI would report it.
  for (const p of turn.proposals) {
    try {
      const out = applyAction(db, p);
      notes.push(`the user APPROVED your proposal "${p.summary}" (${out.result})`);
    } catch (e) {
      notes.push(`applying "${p.summary}" FAILED: ${(e as Error).message}`);
    }
  }
  undo();
  histories.set(c.id, messages);
  const r: CaseRun = {
    answer: turn.answer,
    tools: turn.steps.map((s) => ({ name: s.call.name, input: s.call.input, isError: s.result?.isError, result: s.result?.content })),
    proposals: turn.proposals.map((p) => ({ type: p.type, summary: p.summary, payload: p.payload })),
    model: turn.model,
    ms: Date.now() - t0,
    error: turn.error,
  };
  const g = grade(c, r);
  rows.push({ c, r, g });
  console.log(g.pass ? 'PASS' : `CHECK (${g.notes.join('; ')})`);
}

const outDir = fileURLToPath(new URL('./out', import.meta.url));
mkdirSync(outDir, { recursive: true });
const name = cfg.mock ? 'mock' : cfg.provider;
const file = `${outDir}/transcript-${name}.md`;
writeFileSync(file, transcript(`Copilot evaluation · ${name} · ${rows[0]?.r.model ?? ''}`, rows));
console.log(`\n${rows.filter((x) => x.g.pass).length} / ${rows.length} passed the automatic checks. Transcript: ${file}`);
