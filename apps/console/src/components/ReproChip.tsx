import type { ReproStatus } from '../data/incident';
import { IconCheck } from './icons';

export function ReproChip({ status, runs }: { status: ReproStatus; runs?: { passed: number; total: number } }) {
  if (status === 'reproduced')
    return (
      <span className="inline-flex items-center gap-1 rounded bg-failing px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-bg" data-repro="reproduced">
        <IconCheck className="size-3" /> Reproduced{runs ? ` ${runs.passed}/${runs.total}` : ''}
      </span>
    );
  if (status === 'not-reproduced')
    return (
      <span className="inline-flex items-center rounded border border-matched px-1.5 py-0.5 text-[11px] uppercase tracking-wide text-muted" data-repro="not-reproduced">
        Not reproduced{runs ? ` ${runs.passed}/${runs.total}` : ''}
      </span>
    );
  return <span className="text-[12px] text-faint" data-repro="not-run">not run</span>;
}
