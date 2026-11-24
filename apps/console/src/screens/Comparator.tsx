import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { analyze, type Analysis, type Capsule, type Fact, type RowKind } from '@bugprint/core';
import { drawable, laneTimeToY, placeBars, ROW, fmtDur, type PlacedBar } from '../components/layout';
import { alignable, type BugprintEvent } from '@bugprint/core';
import { EventChip, type ChipTone } from '../components/EventChip';
import { EventDetail } from '../components/EventDetail';
import { FactList } from '../components/FactList';
import { useWorkspace } from '../data/workspace';

const GAP = 96;
const BAR_W = 7;
const TRACK = 10;

function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) => setW(e!.contentRect.width));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

const toneFor = (k: RowKind, lane: 'failing' | 'baseline'): ChipTone =>
  k === 'match' || k === 'reordered' ? 'matched' : k === 'diff' ? 'diff' : lane;

export function Comparator({ capsule, initialFact }: { capsule: Capsule; initialFact?: string }) {
  const { config } = useWorkspace();
  const analysis: Analysis = useMemo(() => analyze(capsule.failing, capsule.baseline, config.alignCosts), [capsule, config.alignCosts]);
  const reduce = useReducedMotion() ?? false;
  const [ref, width] = useWidth<HTMLDivElement>();
  const [hoverFact, setHoverFact] = useState<string | null>(null);
  const [pinnedFact, setPinnedFact] = useState<string | null>(initialFact ?? null);
  const [selected, setSelected] = useState<{ run: 'failing' | 'baseline'; id: string } | null>(null);
  const [pulsed, setPulsed] = useState(reduce);

  useEffect(() => {
    if (reduce) return setPulsed(true);
    const t = setTimeout(() => setPulsed(true), 1350);
    return () => clearTimeout(t);
  }, [reduce, capsule.id]);

  // Once the lanes have aligned, bring the fact opened from an evidence chip (or else the first
  // divergence) into view if it is below the fold.
  useEffect(() => {
    if (!pulsed) return;
    const f = initialFact ? analysis.facts.find((x) => x.id === initialFact) : undefined;
    const target = f?.failing[0] ?? f?.baseline[0];
    const el = target
      ? document.querySelector(`[data-event-id="${CSS.escape(target)}"]`)
      : document.querySelector('[data-testid="divergence-marker"]');
    const r = el?.getBoundingClientRect();
    if (el && r && (r.top < 0 || r.bottom > window.innerHeight)) el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
  }, [pulsed, initialFact, analysis, reduce]);

  const baseline = capsule.baseline;
  const failing = capsule.failing;
  const layout = useMemo(() => alignedLayout(capsule, analysis), [capsule, analysis]);
  const yF = layout.yF;
  const yB = layout.yB;
  const placedF = failing.events.filter((e) => yF.has(e.id)).map((ev) => ({ ev, y: yF.get(ev.id)! }));
  const placedB = baseline ? baseline.events.filter((e) => yB.has(e.id)).map((ev) => ({ ev, y: yB.get(ev.id)! })) : [];
  const endF = Math.max(...failing.events.map((e) => e.t), 0);
  const endB = baseline ? Math.max(...baseline.events.map((e) => e.t), 0) : 0;
  const barsF = useMemo(() => placeBars(failing.events, yF, laneTimeToY(placedF.map((p) => ({ t: p.ev.t, y: p.y }))), endF), [failing, yF, endF]); // eslint-disable-line react-hooks/exhaustive-deps
  const barsB = useMemo(
    () => (baseline ? placeBars(baseline.events, yB, laneTimeToY(placedB.map((p) => ({ t: p.ev.t, y: p.y }))), endB) : { bars: [], tracks: 1 }),
    [baseline, yB, endB], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const scale = { height: layout.height, breaks: layout.breaks };

  // Row kind per event, and connector pairs in alignment order.
  const kindF = new Map<string, RowKind>();
  const kindB = new Map<string, RowKind>();
  const pairs: Array<{ f: string; b: string; kind: RowKind; row: number }> = [];
  analysis.rows.forEach((r, i) => {
    if (r.failing) kindF.set(r.failing, r.kind);
    if (r.baseline) kindB.set(r.baseline, r.kind);
    if (r.failing && r.baseline) pairs.push({ f: r.failing, b: r.baseline, kind: r.kind, row: i });
  });
  const divRow = analysis.firstDivergence?.row ?? -1;
  const divIds = new Set(divRow >= 0 ? [analysis.rows[divRow]!.failing, analysis.rows[divRow]!.baseline].filter(Boolean) as string[] : []);
  const activeFact = pinnedFact ?? hoverFact;
  const fact: Fact | undefined = analysis.facts.find((f) => f.id === activeFact);
  const hl = fact ? new Set([...fact.failing, ...fact.baseline]) : null;

  const single = !baseline;
  const gF = barsF.tracks * TRACK + 10;
  const gB = barsB.tracks * TRACK + 10;
  const laneW = single ? width - gF : (width - GAP) / 2;
  const xB = gB; // baseline chips start
  const wB = laneW - gB;
  const xF = single ? 0 : laneW + GAP;
  const wF = laneW - (single ? 0 : gF);
  const failingGutterX = single ? width - gF : width - gF;

  const redacted = useMemo(() => new Set(capsule.redaction.paths), [capsule]);
  const selectedEv = selected ? (selected.run === 'failing' ? failing : baseline!)?.events.find((e) => e.id === selected.id) : undefined;
  const selectedIdx = selected && selectedEv ? (selected.run === 'failing' ? failing : baseline!).events.indexOf(selectedEv) : -1;

  const prefixCount = divRow >= 0 ? pairs.filter((p) => p.row < divRow).length : pairs.length;
  const drawDur = 0.85;

  const bar = (b: PlacedBar, x: number, key: string, lane: 'failing' | 'baseline') => {
    const dim = hl ? !hl.has(b.ev.id) : false;
    const bad = b.ev.status === undefined || b.ev.status === 0 || b.ev.status >= 400;
    const colour = lane === 'failing' ? (kindF.get(b.ev.id) === 'match' || kindF.get(b.ev.id) === 'reordered' ? '#7d8a9c' : '#ff8a3d') : kindB.get(b.ev.id) === 'match' || kindB.get(b.ev.id) === 'reordered' ? '#7d8a9c' : '#5aa9ff';
    return (
      <g key={key} opacity={dim ? 0.25 : 1} data-bar={b.ev.id} data-lane={lane}>
        <title>{`${b.ev.method} ${b.ev.path} ${b.ev.status ?? 'pending'} · ${b.ev.end !== undefined ? fmtDur(b.ev.end - b.ev.t) : 'no response'}`}</title>
        <rect x={x} y={b.y1} width={BAR_W} height={b.y2 - b.y1} rx={2} fill={colour} fillOpacity={bad ? 0.95 : 0.75} stroke={bad ? '#ff8a3d' : 'none'} strokeDasharray={b.open ? '3 2' : undefined} />
      </g>
    );
  };

  const baselineLine = baseline
    ? baseline.source === 'local-buffer'
      ? `Matched from this browser's history${baseline.similarity !== undefined ? `, similarity ${baseline.similarity.toFixed(2)}` : ''}${baseline.outcomeEvidence === 'no-failure-observed' ? ' (the app reports no outcomes; this run showed no failure)' : ''}`
      : `Matched from the team baseline library${baseline.similarity !== undefined ? `, similarity ${baseline.similarity.toFixed(2)}` : ''}`
    : null;

  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1fr_380px] gap-5">
      <div className="min-w-0">
        {/* First divergence strip */}
        <motion.div
          initial={reduce ? false : { opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: reduce ? 0 : 1.3, duration: 0.3 }}
          className="mb-3 rounded-lg border border-line bg-panel px-4 py-3"
          data-testid="divergence-strip"
        >
          {analysis.firstDivergence ? (
            <div className="flex items-start gap-3">
              <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-failing bp-pulse" aria-hidden />
              <div className="min-w-0">
                <div className="text-[11px] uppercase tracking-wider text-faint">First divergence</div>
                <p className="text-[15px]">{analysis.firstDivergence.summary}</p>
              </div>
              <button
                type="button"
                onClick={() => setPinnedFact(pinnedFact === analysis.firstDivergence!.factId ? null : analysis.firstDivergence!.factId)}
                className="ml-auto shrink-0 rounded border border-failing/60 px-1.5 py-0.5 font-mono text-[12px] text-failing hover:bg-failing-soft"
              >
                {analysis.firstDivergence.factId}
              </button>
            </div>
          ) : (
            <div>
              <div className="text-[11px] uppercase tracking-wider text-faint">No matching successful run</div>
              <p className="text-[14px] text-muted">
                {capsule.baselineNote ? `${capsule.baselineNote[0]!.toUpperCase()}${capsule.baselineNote.slice(1)}.` : 'No successful run of this flow was available.'} The failing run is shown alone, and
                facts below come from it only.
              </p>
            </div>
          )}
        </motion.div>

        <div className="mb-2 flex items-center justify-between text-[12px] text-muted">
          {single ? (
            <span className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-failing" aria-hidden /> Failing run
            </span>
          ) : (
            <>
              <span className="flex items-center gap-2">
                <span className="size-2 rounded-full bg-baseline" aria-hidden /> Matched successful run
                <span className="text-faint">· {baselineLine}</span>
              </span>
              <span className="flex items-center gap-2">
                Failing run <span className="size-2 rounded-full bg-failing" aria-hidden />
              </span>
            </>
          )}
        </div>

        <div ref={ref} className="relative rounded-lg border border-line bg-bg" style={{ height: scale.height }} data-testid="comparator">
          {width > 0 && (
            <>
              <svg className="absolute inset-0 overflow-visible" width={width} height={scale.height} aria-hidden>
                {/* axis breaks across the middle */}
                {scale.breaks.map((b, i) => (
                  <g key={i}>
                    <line x1={0} x2={width} y1={b.y} y2={b.y} stroke="#233040" strokeDasharray="2 4" />
                    <text x={single ? 8 : laneW + GAP / 2} y={b.y + 4} textAnchor={single ? 'start' : 'middle'} fontSize={10.5} fill="#8a97a8" fontFamily="JetBrains Mono, monospace" paintOrder="stroke" stroke="#0b0f14" strokeWidth={4}>
                      {b.label}
                    </text>
                  </g>
                ))}
                {/* connectors */}
                {!single &&
                  pairs.map((p, i) => {
                    const y1 = yB.get(p.b);
                    const y2 = yF.get(p.f);
                    if (y1 === undefined || y2 === undefined) return null;
                    const x1 = laneW;
                    const x2 = laneW + GAP;
                    const diff = p.kind === 'diff';
                    const isDiv = p.row === divRow;
                    const before = i < prefixCount;
                    const dim = hl ? !(hl.has(p.f) || hl.has(p.b)) : false;
                    const d = `M${x1},${y1} C${x1 + GAP / 2},${y1} ${x2 - GAP / 2},${y2} ${x2},${y2}`;
                    return (
                      <motion.path
                        key={`${p.f}-${p.b}`}
                        d={d}
                        fill="none"
                        stroke={diff || isDiv ? '#ff8a3d' : '#4a586b'}
                        strokeWidth={diff || isDiv ? 1.5 : 1}
                        strokeDasharray={diff ? '4 3' : undefined}
                        data-connector={p.kind}
                        initial={reduce ? false : before ? { pathLength: 0, opacity: 1 } : { opacity: 0 }}
                        animate={{ pathLength: 1, opacity: dim ? 0.15 : 1 }}
                        transition={
                          reduce
                            ? { duration: 0 }
                            : before
                              ? { pathLength: { delay: 0.45 + (i / Math.max(1, prefixCount)) * drawDur, duration: 0.12 }, opacity: { duration: 0.15 } }
                              : { opacity: { delay: hl ? 0 : 1.75, duration: 0.4 } }
                        }
                      />
                    );
                  })}
                {/* request bars in the outer gutters */}
                {!single && barsB.bars.map((b) => bar(b, 6 + (barsB.tracks - 1 - b.track) * TRACK, `b-${b.ev.id}`, 'baseline'))}
                {barsF.bars.map((b) => bar(b, failingGutterX + 4 + b.track * TRACK, `f-${b.ev.id}`, 'failing'))}
              </svg>

              {!single && divRow >= 0 && (() => {
                const r = analysis.rows[divRow]!;
                const y = (r.failing ? yF.get(r.failing) : undefined) ?? (r.baseline ? yB.get(r.baseline) : undefined);
                if (y === undefined) return null;
                return (
                  <motion.div
                    className="pointer-events-none absolute flex items-center justify-center"
                    style={{ left: laneW, width: GAP, top: y - 9, height: 18 }}
                    initial={reduce ? false : { opacity: 0, scale: 0.6 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ delay: reduce ? 0 : 1.3, duration: 0.25 }}
                    data-testid="divergence-marker"
                  >
                    <span className="flex items-center gap-1 rounded-full border border-failing bg-bg px-1.5 text-[10px] font-medium uppercase tracking-wide text-failing">
                      <span className={`size-1.5 rounded-full bg-failing ${pulsed ? 'bp-pulse' : ''}`} />
                      diverges
                    </span>
                  </motion.div>
                );
              })()}
              {!single && (
                <motion.div className="absolute inset-y-0 left-0" style={{ width: laneW }} initial={reduce ? false : { x: -48, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ duration: reduce ? 0 : 0.45, ease: 'easeOut' }} data-lane="baseline">
                  {placedB.map(({ ev, y }) => (
                    <EventChip
                      key={ev.id}
                      ev={ev}
                      y={y}
                      x={xB}
                      width={wB - 4}
                      tone={kindB.has(ev.id) ? toneFor(kindB.get(ev.id)!, 'baseline') : 'single'}
                      highlighted={hl ? hl.has(ev.id) : null}
                      divergence={divIds.has(ev.id)}
                      pulse={pulsed && divIds.has(ev.id)}
                      selected={selected?.id === ev.id && selected.run === 'baseline'}
                      onSelect={() => setSelected({ run: 'baseline', id: ev.id })}
                    />
                  ))}
                </motion.div>
              )}
              <motion.div className="absolute inset-y-0" style={{ left: xF, width: laneW }} initial={reduce || single ? false : { x: 48, opacity: 0 }} animate={{ x: 0, opacity: 1 }} transition={{ duration: reduce ? 0 : 0.45, ease: 'easeOut' }} data-lane="failing">
                {placedF.map(({ ev, y }) => (
                  <EventChip
                    key={ev.id}
                    ev={ev}
                    y={y}
                    x={4}
                    width={wF - 8}
                    align="right"
                    tone={single || !kindF.has(ev.id) ? 'single' : toneFor(kindF.get(ev.id)!, 'failing')}
                    highlighted={hl ? hl.has(ev.id) : null}
                    divergence={divIds.has(ev.id)}
                    pulse={pulsed && divIds.has(ev.id)}
                    selected={selected?.id === ev.id && selected.run === 'failing'}
                    onSelect={() => setSelected({ run: 'failing', id: ev.id })}
                  />
                ))}
              </motion.div>
            </>
          )}
        </div>
        <Legend single={single} />
      </div>

      <aside className="space-y-3 xl:sticky xl:top-4 xl:self-start xl:max-h-[calc(100vh-2rem)] xl:overflow-y-auto">
        {selectedEv && selected && (
          <EventDetail ev={selectedEv} run={selected.run} index={selectedIdx} redactedPaths={redacted} onClose={() => setSelected(null)} />
        )}
        <FactList
          facts={analysis.facts}
          firstDivergenceId={analysis.firstDivergence?.factId}
          active={activeFact}
          pinned={pinnedFact}
          onHover={setHoverFact}
          onPin={(id) => {
            setPinnedFact(pinnedFact === id ? null : id);
            const f = analysis.facts.find((x) => x.id === id);
            const target = f?.failing[0] ?? f?.baseline[0];
            if (target) document.querySelector(`[data-event-id="${CSS.escape(target)}"]`)?.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
          }}
        />
      </aside>
    </div>
  );
}

function Legend({ single }: { single: boolean }) {
  const item = (cls: string, text: string) => (
    <span className="flex items-center gap-1.5">
      <span className={`inline-block h-3 w-[3px] rounded ${cls}`} aria-hidden />
      {text}
    </span>
  );
  return (
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-muted">
      {!single && item('bg-matched', 'grey line: same event in both runs')}
      {!single && item('bg-failing', 'orange: only in the failing run, or differs')}
      {!single && item('bg-baseline', 'blue: only in the matched successful run')}
      <span className="flex items-center gap-1.5">
        <span className="inline-block h-3 w-1.5 rounded bg-matched/60" aria-hidden /> bars: requests from start to end
      </span>
      <span className="flex items-center gap-1.5">
        <span className="inline-block size-2.5 rounded-full border-2 border-failing" aria-hidden /> first divergence
      </span>
    </div>
  );
}

export { ROW };

const BREAK = 24;

/**
 * Row layout: each alignment row is one line, so matched events sit side by side. Events that are not
 * aligned (state snapshots, warnings) get their own row after the previous aligned event of their lane.
 * Gaps over 1 s in either run get a labelled break.
 */
function alignedLayout(capsule: Capsule, analysis: Analysis) {
  const f = capsule.failing.events;
  const b = capsule.baseline?.events ?? [];
  const byIdF = new Map(f.map((e) => [e.id, e]));
  const byIdB = new Map(b.map((e) => [e.id, e]));
  type R = { f?: BugprintEvent; b?: BugprintEvent };
  const rowOfF = new Map<string, number>();
  const rowOfB = new Map<string, number>();
  analysis.rows.forEach((r, i) => {
    if (r.failing) rowOfF.set(r.failing, i);
    if (r.baseline) rowOfB.set(r.baseline, i);
  });
  const after = new Map<number, R[]>();
  const attach = (events: BugprintEvent[], rowOf: Map<string, number>, side: 'f' | 'b') => {
    let lastRow = -1;
    for (const e of events) {
      if (!drawable(e)) continue;
      if (alignable(e) && rowOf.has(e.id)) {
        lastRow = Math.max(lastRow, rowOf.get(e.id)!);
        continue;
      }
      const list = after.get(lastRow) ?? after.set(lastRow, []).get(lastRow)!;
      list.push(side === 'f' ? { f: e } : { b: e });
    }
  };
  attach(f, rowOfF, 'f');
  attach(b, rowOfB, 'b');
  const rows: R[] = [...(after.get(-1) ?? [])];
  analysis.rows.forEach((r, i) => {
    rows.push({ f: r.failing ? byIdF.get(r.failing) : undefined, b: r.baseline ? byIdB.get(r.baseline) : undefined });
    rows.push(...(after.get(i) ?? []));
  });

  const yF = new Map<string, number>();
  const yB = new Map<string, number>();
  const breaks: Array<{ y: number; label: string }> = [];
  let y = ROW / 2 + 10;
  let lastTF: number | undefined;
  let lastTB: number | undefined;
  rows.forEach((r, i) => {
    const dF = r.f && lastTF !== undefined ? r.f.t - lastTF : 0;
    const dB = r.b && lastTB !== undefined ? r.b.t - lastTB : 0;
    if (i > 0) {
      if (Math.max(dF, dB) > 1000) {
        const label = dF >= dB ? `+${fmtDur(dF)} failing` : `+${fmtDur(dB)} successful`;
        breaks.push({ y: y + ROW / 2 + BREAK / 2 - 4, label });
        y += BREAK;
      }
      y += ROW;
    }
    if (r.f) {
      yF.set(r.f.id, y);
      lastTF = Math.max(lastTF ?? -Infinity, r.f.t);
    }
    if (r.b) {
      yB.set(r.b.id, y);
      lastTB = Math.max(lastTB ?? -Infinity, r.b.t);
    }
  });
  return { yF, yB, breaks, height: y + ROW };
}
