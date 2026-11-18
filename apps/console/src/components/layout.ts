import type { BugprintEvent, RequestEvent } from '@bugprint/core';

export const ROW = 30;

export type TimeScale = {
  y(t: number): number;
  height: number;
  /** Compressed stretches of time, drawn as axis breaks. */
  breaks: Array<{ y: number; dt: number }>;
  ticks: Array<{ y: number; t: number }>;
};

/** A shared, gap-compressed vertical time axis for one or two runs (times in ms since run start). */
export function buildScale(runs: BugprintEvent[][]): TimeScale {
  const ts = new Set<number>();
  for (const evs of runs)
    for (const e of evs) {
      ts.add(Math.round(e.t));
      if (e.type === 'request' && e.end !== undefined) ts.add(Math.round(e.end));
    }
  const times = [...ts].sort((a, b) => a - b);
  const ys: number[] = [];
  const breaks: TimeScale['breaks'] = [];
  let y = ROW / 2 + 8;
  times.forEach((t, i) => {
    if (i > 0) {
      const dt = t - times[i - 1]!;
      const dy = dt <= 150 ? ROW : ROW + Math.min(70, 22 * Math.log2(dt / 150));
      if (dt > 1000) breaks.push({ y: y + dy / 2, dt });
      y += dy;
    }
    ys.push(y);
  });
  const yOf = (t: number) => {
    const r = Math.round(t);
    let lo = 0;
    let hi = times.length - 1;
    if (!times.length) return 0;
    if (r <= times[0]!) return ys[0]!;
    if (r >= times[hi]!) return ys[hi]!;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (times[mid]! <= r) lo = mid;
      else hi = mid;
    }
    const f = (r - times[lo]!) / (times[hi]! - times[lo]!);
    return ys[lo]! + f * (ys[hi]! - ys[lo]!);
  };
  // About one tick every ~120 px.
  const ticks: TimeScale['ticks'] = [];
  let lastY = -Infinity;
  times.forEach((t, i) => {
    if (ys[i]! - lastY >= 120) {
      ticks.push({ y: ys[i]!, t });
      lastY = ys[i]!;
    }
  });
  return { y: yOf, height: y + ROW, breaks, ticks };
}

export type PlacedEvent = { ev: BugprintEvent; y: number };

/** Events that are drawn as rows (long tasks are noise). */
export const drawable = (e: BugprintEvent) => e.type !== 'longtask';

export function placeEvents(events: BugprintEvent[], scale: TimeScale): PlacedEvent[] {
  let prev = -Infinity;
  return events.filter(drawable).map((ev) => {
    const y = Math.max(scale.y(ev.t), prev + ROW);
    prev = y;
    return { ev, y };
  });
}

export type PlacedBar = { ev: RequestEvent; y1: number; y2: number; track: number; open: boolean };

/** Request bars, stacked into tracks so overlapping requests sit side by side. `yAt` maps a lane time to y. */
export function placeBars(events: BugprintEvent[], placed: Map<string, number>, yAt: (t: number) => number, runEnd: number): { bars: PlacedBar[]; tracks: number } {
  const reqs = events.filter((e): e is RequestEvent => e.type === 'request' && placed.has(e.id)).sort((a, b) => a.t - b.t);
  const trackEnds: number[] = [];
  const bars = reqs.map((ev) => {
    const end = ev.end ?? runEnd;
    let track = trackEnds.findIndex((te) => te <= ev.t);
    if (track < 0) track = trackEnds.push(0) - 1;
    trackEnds[track] = end;
    const y1 = placed.get(ev.id)!;
    const y2 = Math.max(y1 + 8, yAt(end));
    return { ev, y1, y2, track, open: ev.end === undefined };
  });
  return { bars, tracks: Math.max(1, trackEnds.length) };
}

/** Monotone time-to-y mapping for one lane, from its placed events. */
export function laneTimeToY(points: Array<{ t: number; y: number }>): (t: number) => number {
  const pts = [...points].sort((a, b) => a.t - b.t);
  let maxY = -Infinity;
  for (const p of pts) maxY = p.y = Math.max(maxY, p.y);
  return (t: number) => {
    if (!pts.length) return 0;
    if (t <= pts[0]!.t) return pts[0]!.y;
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1]!;
      const b = pts[i]!;
      if (t <= b.t) return a.y + ((t - a.t) / Math.max(1e-6, b.t - a.t)) * (b.y - a.y);
    }
    return pts[pts.length - 1]!.y + ROW / 2;
  };
}

export const fmtT = (ms: number) => (ms >= 10_000 ? `${(ms / 1000).toFixed(1)}s` : `${(ms / 1000).toFixed(2)}s`);
export const fmtDur = (ms: number) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms)} ms`);
