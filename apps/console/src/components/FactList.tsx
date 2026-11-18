import type { Fact, FactType } from '@bugprint/core';

const TYPE_LABEL: Record<FactType, { label: string; cls: string }> = {
  MATCH: { label: 'match', cls: 'text-matched border-line-strong' },
  ONLY_FAILING: { label: 'only failing', cls: 'text-failing border-failing/50' },
  ONLY_BASELINE: { label: 'only successful', cls: 'text-baseline border-baseline/50' },
  STATUS_DIFF: { label: 'status differs', cls: 'text-failing border-failing/50' },
  ORDER: { label: 'order differs', cls: 'text-failing border-failing/50' },
  TIMING: { label: 'timing differs', cls: 'text-failing border-failing/50' },
  CONCURRENCY: { label: 'concurrency', cls: 'text-failing border-failing/50' },
  STUCK: { label: 'stuck', cls: 'text-failing border-failing/50' },
  STATE_DIFF: { label: 'state differs', cls: 'text-text border-line-strong' },
};

export function FactList(props: {
  facts: Fact[];
  firstDivergenceId?: string;
  active: string | null;
  pinned: string | null;
  onHover(id: string | null): void;
  onPin(id: string): void;
}) {
  return (
    <section aria-label="Facts" className="rounded-lg border border-line bg-panel">
      <header className="flex items-baseline justify-between border-b border-line px-3 py-2">
        <h2 className="text-[13px] font-medium">Facts</h2>
        <span className="text-[11.5px] text-faint">measured by code · hover to highlight</span>
      </header>
      <ol className="divide-y divide-line" onMouseLeave={() => props.onHover(null)}>
        {props.facts.map((f) => {
          const t = TYPE_LABEL[f.type];
          const active = props.active === f.id;
          return (
            <li key={f.id}>
              <button
                type="button"
                data-fact={f.id}
                aria-pressed={props.pinned === f.id}
                onMouseEnter={() => props.onHover(f.id)}
                onFocus={() => props.onHover(f.id)}
                onBlur={() => props.onHover(null)}
                onClick={() => props.onPin(f.id)}
                className={`flex w-full gap-2.5 px-3 py-2 text-left transition-colors ${active ? 'bg-panel-2' : 'hover:bg-panel-2/60'}`}
              >
                <span className={`mt-px shrink-0 font-mono text-[12px] ${f.id === props.firstDivergenceId ? 'text-failing' : 'text-muted'}`}>{f.id}</span>
                <span className="min-w-0">
                  <span className={`mr-1.5 inline-block rounded border px-1 text-[10.5px] uppercase tracking-wide ${t.cls}`}>{t.label}</span>
                  {f.id === props.firstDivergenceId && <span className="mr-1.5 inline-block rounded bg-failing px-1 text-[10.5px] uppercase tracking-wide text-bg">first divergence</span>}
                  <span className="font-mono text-[12.5px] leading-snug text-text break-words">{f.text}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
