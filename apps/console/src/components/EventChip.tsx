import type { BugprintEvent } from '@bugprint/core';
import { EventIcon } from './icons';
import { eventLabel, statusTone } from './event-text';
import { fmtT, ROW } from './layout';

export type ChipTone = 'matched' | 'failing' | 'baseline' | 'diff' | 'single';

const TONE: Record<ChipTone, { border: string; text: string; tag?: string }> = {
  matched: { border: 'border-line', text: 'text-text' },
  single: { border: 'border-line', text: 'text-text' },
  failing: { border: 'border-failing/70', text: 'text-text', tag: 'failing only' },
  baseline: { border: 'border-baseline/70', text: 'text-text', tag: 'successful only' },
  diff: { border: 'border-failing/70 border-dashed', text: 'text-text', tag: 'differs' },
};

export function EventChip(props: {
  ev: BugprintEvent;
  y: number;
  x: number;
  width: number;
  tone: ChipTone;
  /** null = no highlight active; true/false = part of the highlighted fact or not. */
  highlighted: boolean | null;
  divergence?: boolean;
  pulse?: boolean;
  selected?: boolean;
  align?: 'left' | 'right';
  onSelect?: () => void;
}) {
  const { ev, tone } = props;
  const label = eventLabel(ev);
  const t = TONE[tone];
  const bad = statusTone(ev) === 'bad';
  const dim = props.highlighted === false;
  const ring = props.highlighted === true ? 'ring-2 ring-text/80' : props.selected ? 'ring-2 ring-baseline' : '';
  const sideAccent = tone === 'failing' ? 'bg-failing' : tone === 'baseline' ? 'bg-baseline' : tone === 'diff' ? 'bg-failing' : 'bg-transparent';
  return (
    <button
      type="button"
      data-event-id={ev.id}
      data-tone={tone}
      data-highlighted={props.highlighted === true ? 'true' : undefined}
      data-divergence={props.divergence ? 'true' : undefined}
      onClick={props.onSelect}
      title={`${label.main}${label.detail ? ` — ${label.detail}` : ''}${t.tag ? ` (${t.tag})` : ''}`}
      className={`absolute flex items-center gap-2 rounded-md border bg-panel-2 px-2 text-left font-mono text-[12.5px] leading-none transition-[opacity,box-shadow] duration-150 hover:border-line-strong ${t.border} ${t.text} ${ring} ${
        dim ? 'opacity-30' : 'opacity-100'
      } ${props.divergence ? 'border-failing! border-solid!' : ''} ${props.pulse ? 'bp-pulse' : ''}`}
      style={{ top: props.y - (ROW - 6) / 2, left: props.x, width: props.width, height: ROW - 6 }}
    >
      <span className={`absolute inset-y-1 ${props.align === 'right' ? 'right-0 rounded-l' : 'left-0 rounded-r'} w-[3px] ${sideAccent}`} aria-hidden />
      <span className={`shrink-0 ${bad ? 'text-failing' : 'text-muted'}`}>
        <EventIcon ev={ev} />
      </span>
      <span className="truncate">{label.main}</span>
      {label.detail && <span className={`truncate shrink ${bad ? 'text-failing' : 'text-muted'}`}>{label.detail}</span>}
      <span className="ml-auto shrink-0 pl-1 text-[11px] text-faint tabular-nums">{fmtT(ev.t)}</span>
      {t.tag && <span className="sr-only">({t.tag})</span>}
    </button>
  );
}
