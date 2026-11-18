import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Capsule } from '@bugprint/core';
import { buildScale, fmtDur, placeBars, placeEvents } from '../components/layout';
import { EventChip } from '../components/EventChip';
import { EventDetail } from '../components/EventDetail';

const AXIS = 64;
const TRACK = 10;

/** Execution Timeline: one run, every event in time order, requests as bars. */
export function Timeline({ capsule, run }: { capsule: Capsule; run: 'failing' | 'baseline' }) {
  const r = run === 'failing' ? capsule.failing : capsule.baseline;
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(e!.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  const events = r?.events ?? [];
  const scale = useMemo(() => buildScale([events]), [events]);
  const placed = useMemo(() => placeEvents(events, scale), [events, scale]);
  const yMap = useMemo(() => new Map(placed.map((p) => [p.ev.id, p.y])), [placed]);
  const end = Math.max(0, ...events.map((e) => e.t));
  const { bars, tracks } = useMemo(() => placeBars(events, yMap, scale.y, end), [events, yMap, scale, end]);
  const redacted = useMemo(() => new Set(capsule.redaction.paths), [capsule]);

  if (!r) return <p className="text-muted">This incident has no matched successful run.</p>;
  const gutter = tracks * TRACK + 12;
  const chipX = AXIS + gutter;
  const sel = events.find((e) => e.id === selected);

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1fr_380px] gap-5">
      <div className="min-w-0">
        <p className="mb-2 text-[12px] text-muted">
          {run === 'failing' ? 'Failing run' : 'Matched successful run'} · {events.length} events · flow <span className="font-mono">{r.flow}</span> · times since page load
        </p>
        <div ref={ref} className="relative rounded-lg border border-line bg-bg" style={{ height: scale.height }} data-testid="timeline">
          {width > 0 && (
            <>
              <svg className="absolute inset-0" width={width} height={scale.height} aria-hidden>
                <line x1={AXIS - 8} x2={AXIS - 8} y1={0} y2={scale.height} stroke="#233040" />
                {scale.ticks.map((tk) => (
                  <text key={tk.y} x={AXIS - 14} y={tk.y + 3} textAnchor="end" fontSize={10.5} fill="#66758a" fontFamily="JetBrains Mono, monospace">
                    {(tk.t / 1000).toFixed(2)}s
                  </text>
                ))}
                {scale.breaks.map((b, i) => (
                  <g key={i}>
                    <line x1={AXIS - 8} x2={width} y1={b.y} y2={b.y} stroke="#233040" strokeDasharray="2 4" />
                    <text x={AXIS} y={b.y - 3} fontSize={10.5} fill="#66758a" fontFamily="JetBrains Mono, monospace">
                      +{fmtDur(b.dt)}
                    </text>
                  </g>
                ))}
                {bars.map((b) => {
                  const bad = b.ev.status === undefined || b.ev.status === 0 || b.ev.status >= 400;
                  return (
                    <rect
                      key={b.ev.id}
                      data-bar={b.ev.id}
                      x={AXIS + b.track * TRACK}
                      y={b.y1}
                      width={6}
                      height={b.y2 - b.y1}
                      rx={2}
                      fill={bad ? '#ff8a3d' : '#7d8a9c'}
                      fillOpacity={0.7}
                      strokeDasharray={b.open ? '3 2' : undefined}
                      stroke={b.open ? '#ff8a3d' : 'none'}
                    />
                  );
                })}
              </svg>
              {placed.map(({ ev, y }) => (
                <EventChip key={ev.id} ev={ev} y={y} x={chipX} width={width - chipX - 8} tone="single" highlighted={null} selected={selected === ev.id} onSelect={() => setSelected(ev.id)} />
              ))}
            </>
          )}
        </div>
      </div>
      <aside className="xl:sticky xl:top-4 xl:self-start">
        {sel ? (
          <EventDetail ev={sel} run={run} index={events.indexOf(sel)} redactedPaths={redacted} onClose={() => setSelected(null)} />
        ) : (
          <p className="rounded-lg border border-dashed border-line p-4 text-[13px] text-muted">Select an event to see its recorded fields. Values replaced by redaction are marked.</p>
        )}
      </aside>
    </div>
  );
}
