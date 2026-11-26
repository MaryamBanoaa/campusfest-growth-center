import { ListPlus, Sparkles } from 'lucide-react';
import type { Insight } from '../data/insights';
import { useWorkspace } from '../state';
import { BasisTag, Button, SeverityBadge } from './kit';
import { useTaskEditor } from './TaskModal';

/** One diagnostic finding, with its evidence and two ways to act on it: make a task, or ask the copilot why. */
export function InsightCard({ insight, compact }: { insight: Insight; compact?: boolean }) {
  const { askCopilot, asOf } = useWorkspace();
  const { openTask } = useTaskEditor();
  return (
    <article className="rounded-xl border border-hair bg-white p-3">
      <div className="mb-1.5 flex items-center gap-1.5">
        <SeverityBadge severity={insight.severity} />
        <BasisTag basis={insight.basis} />
      </div>
      <h4 className="text-[13px] font-semibold leading-snug text-ink">{insight.title}</h4>
      {!compact && <p className="mt-1 text-[12.5px] leading-snug text-ink-2">{insight.detail}</p>}
      {!compact && insight.evidence.length > 0 && (
        <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {insight.evidence.map((e) => (
            <div key={e.label} className="text-[11.5px]">
              <dt className="inline text-ink-3">{e.label} </dt>
              <dd className="inline font-semibold tabular-nums text-ink">{e.value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {insight.task && (
          <Button
            size="sm"
            icon={<ListPlus size={13} />}
            onClick={() =>
              openTask({
                title: insight.task!.title,
                description: insight.task!.description,
                campaign_id: insight.task!.campaign_id ?? insight.campaign_id ?? null,
                owner_id: insight.task!.owner_id ?? null,
                priority: insight.task!.priority,
                expected_impact: insight.task!.expected_impact ?? null,
                evidence: `As of ${asOf}: ${insight.title}. ${insight.evidence.map((e) => `${e.label} ${e.value}`).join('; ')}.`,
                source: 'recommendation',
                due_in_days: insight.task!.due_in_days,
              })
            }
          >
            Create task
          </Button>
        )}
        <Button size="sm" variant="ghost" icon={<Sparkles size={13} />} onClick={() => askCopilot(`Explain this finding and tell me what to do about it: "${insight.title}". Check the numbers yourself first.`)}>
          Ask copilot
        </Button>
      </div>
    </article>
  );
}
