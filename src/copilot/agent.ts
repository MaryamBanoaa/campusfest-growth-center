/**
 * The agent loop. It runs in the browser: ask the model, execute the tools it requests against the live
 * workspace database, send the results back, and repeat until it answers. Every tool call and result is kept
 * as evidence the user can open.
 */
import type { Db } from '../data/db';
import { buildContext } from './context';
import { executeTool, type ProposedAction } from './toolExec';
import { TOOL_LABELS } from './toolSpecs';
import type { ChatMessage, ChatResponse, ToolCall, ToolResult } from './types';

/** One model call. The browser passes its transport; the evaluation harness passes a direct provider call. */
export type SendFn = (messages: ChatMessage[], signal?: AbortSignal) => Promise<ChatResponse>;

export const MAX_TOOL_ROUNDS = 8;

/** The answer talks about proposed actions or confirmation cards: then propose_actions must have been called. */
export function claimsProposals(text: string): boolean {
  return /(confirm|approv)\w*[^.\n]{0,60}\b(cards?|actions? (?:above|below))|proposing actions|(?:waiting|awaiting|pending) (?:for )?(?:your )?(?:confirmation|approval)|\b(?:drafted|proposed|created|added)\b(?:\s+\S+){0,4}?\s+(?:tasks?|actions?|decisions?)\b/i.test(text);
}

/** A short line of narration between tool calls, as opposed to analysis worth keeping in the answer. */
export function isProgressNote(text: string): boolean {
  return text.length < 320 && !/\n\s*[-*|]|\|.*\|/.test(text);
}

export interface UiStep {
  call: ToolCall;
  label: string;
  result?: ToolResult;
  ms?: number;
}
export interface UiTurn {
  id: string;
  question: string;
  asOf: string;
  steps: UiStep[];
  answer: string;
  status: 'running' | 'done' | 'error' | 'stopped';
  error?: string;
  notice?: string;
  proposals: ProposedAction[];
  model?: string;
  provider?: string;
  /** what the copilot is doing right now, shown while running */
  activity?: string;
}

export interface TurnInput {
  db: Db;
  send: SendFn;
  history: ChatMessage[];
  question: string;
  route: string;
  /** things that happened since the last reply (approvals, dismissals) that the model should know */
  notes: string[];
  signal: AbortSignal;
  onUpdate: (turn: UiTurn) => void;
}

export async function runTurn(input: TurnInput): Promise<{ turn: UiTurn; messages: ChatMessage[] }> {
  const { db, send, question, signal, onUpdate } = input;
  const turn: UiTurn = { id: `t-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, question, asOf: db.getAsOf(), steps: [], answer: '', status: 'running', proposals: [], activity: 'Thinking' };
  const messages: ChatMessage[] = [...input.history, { role: 'user', content: `${buildContext(db, input.route, input.notes)}\n\n${question}` }];
  const emit = () => onUpdate({ ...turn, steps: [...turn.steps], proposals: [...turn.proposals] });
  // Text can arrive in several rounds: short progress notes ("I'll check the task list first"), a substantive analysis
  // written just before a tool call, then the final message. Progress notes go to the activity line; anything
  // substantive is kept, in order, so an analysis written before proposing actions is never lost.
  const said: Array<{ text: string; final: boolean }> = [];
  let nudged = false;
  let checkedEvidence = false;
  const say = (text: string, final = false) => {
    const t = text.trim();
    if (!t) return;
    if (!final && isProgressNote(t)) {
      turn.activity = t.length > 110 ? `${t.slice(0, 107)}…` : t;
      return;
    }
    if (said[said.length - 1]?.text !== t) said.push({ text: t, final });
    turn.answer = said.map((x) => x.text).join('\n\n');
  };
  emit();

  try {
    for (let round = 0; ; round++) {
      if (signal.aborted) throw new DOMException('Stopped', 'AbortError');
      const res: ChatResponse = await send(messages, signal);
      turn.model = res.model;
      turn.provider = res.provider;
      messages.push({ role: 'assistant', text: res.text, toolCalls: res.toolCalls, raw: res.raw });

      if (res.stopReason === 'refusal') {
        say(res.text, true);
        turn.notice = res.refusal ?? 'The model declined this request.';
        break;
      }
      if (!res.toolCalls.length) {
        // Some models write "please confirm the cards" without calling propose_actions, so no card would appear.
        // Ask once for the real call (or an honest correction) instead of showing the user an answer that lies.
        if (!turn.proposals.length && !nudged && round < MAX_TOOL_ROUNDS && claimsProposals(res.text)) {
          nudged = true;
          turn.activity = 'Drafting the actions for your approval';
          emit();
          messages.push({
            role: 'user',
            content:
              '[system check] Your reply describes proposed actions or confirmation cards, but you did not call propose_actions, so the user sees no cards and nothing can be approved. Call propose_actions now with those actions, then give your final reply. If you did not mean to propose anything, reply again without mentioning cards or confirmation.',
          });
          continue;
        }
        // Grounding check: an answer with no data behind it (no tool call this turn and none earlier in the chat)
        // gets one request to look first. Smaller models otherwise answer from general knowledge and cite tables
        // they never read. A follow-up that builds on earlier results is not affected.
        const sawData = turn.steps.length > 0 || input.history.some((m) => m.role === 'tool');
        if (!sawData && !checkedEvidence && round < MAX_TOOL_ROUNDS) {
          checkedEvidence = true;
          turn.activity = 'Checking the data before answering';
          emit();
          messages.push({
            role: 'user',
            content:
              '[system check] You answered without querying the workspace. Use the tools to check the data relevant to the question first, then answer from what you find. If it truly cannot answer the question, say so and say what you checked and what the data does show.',
          });
          continue;
        }
        say(res.text, true);
        if (res.stopReason === 'max_tokens') turn.notice = 'The answer was cut off at the length limit. Ask a narrower question to get the rest.';
        if (!turn.answer.trim()) turn.notice = 'The model returned an empty answer. Please ask again.';
        break;
      }
      if (round >= MAX_TOOL_ROUNDS) {
        say(res.text, true);
        turn.notice = `Stopped after ${MAX_TOOL_ROUNDS} rounds of tool calls. Ask a narrower question, or ask the copilot to summarise what it found so far.`;
        // Close the dangling tool calls so the conversation stays valid for the next turn.
        messages.push({ role: 'tool', results: res.toolCalls.map((c) => ({ id: c.id, name: c.name, isError: true, content: { error: 'Tool budget for this turn is exhausted. Answer with what you already have.' } })) });
        break;
      }

      say(res.text);
      const results: ToolResult[] = [];
      for (const call of res.toolCalls) {
        const step: UiStep = { call, label: TOOL_LABELS[call.name] ?? call.name };
        turn.steps.push(step);
        turn.activity = step.label;
        emit();
        const t0 = performance.now();
        const result = executeTool(
          {
            db,
            // A model sometimes proposes the same action twice in one turn: show it once.
            onProposal: (actions) => {
              for (const a of actions) {
                const key = `${a.type}:${JSON.stringify(a.payload)}`;
                if (!turn.proposals.some((x) => `${x.type}:${JSON.stringify(x.payload)}` === key)) turn.proposals.push(a);
              }
            },
          },
          call,
        );
        step.result = result;
        step.ms = Math.round(performance.now() - t0);
        results.push(result);
        emit();
      }
      messages.push({ role: 'tool', results });
      turn.activity = 'Reading the results';
      emit();
    }
    turn.status = 'done';
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') {
      turn.status = 'stopped';
      turn.notice = 'Stopped.';
    } else {
      turn.status = 'error';
      turn.error = e instanceof Error ? e.message : String(e);
    }
    // Keep the transcript valid for the provider: a turn that ends on tool calls needs matching results.
    const last = messages[messages.length - 1];
    if (last?.role === 'assistant' && last.toolCalls.length) messages.push({ role: 'tool', results: last.toolCalls.map((c) => ({ id: c.id, name: c.name, isError: true, content: { error: 'Interrupted before this tool ran.' } })) });
    if (messages[messages.length - 1]?.role !== 'assistant') messages.push({ role: 'assistant', text: turn.status === 'stopped' ? '(stopped by the user)' : '(the request failed before an answer was produced)', toolCalls: [] });
  }
  turn.activity = undefined;
  emit();
  return { turn, messages };
}
