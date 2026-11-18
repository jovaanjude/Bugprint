import type { BugprintEvent } from '@bugprint/core';
import { EventIcon, IconCross } from './icons';
import { eventLabel } from './event-text';
import { fmtT } from './layout';

function flatten(v: unknown, path: string, out: Array<[string, string]>) {
  if (v !== null && typeof v === 'object') {
    const entries = Array.isArray(v) ? v.map((x, i) => [`[${i}]`, x] as const) : Object.entries(v).map(([k, x]) => [`.${k}`, x] as const);
    if (entries.length === 0) out.push([path, Array.isArray(v) ? '[]' : '{}']);
    for (const [k, x] of entries) flatten(x, path + k, out);
  } else out.push([path, JSON.stringify(v)]);
}

/** Event fields; values replaced by redaction are marked (from the capsule's redaction report paths). */
export function EventDetail({
  ev,
  run,
  index,
  redactedPaths,
  onClose,
}: {
  ev: BugprintEvent;
  run: 'failing' | 'baseline';
  index: number;
  redactedPaths: Set<string>;
  onClose(): void;
}) {
  const rows: Array<[string, string]> = [];
  const { id: _id, t: _t, type: _type, ...rest } = ev;
  flatten(rest, '', rows);
  const prefix = `${run}.events[${index}]`;
  const label = eventLabel(ev);
  return (
    <section aria-label="Event details" className="rounded-lg border border-line bg-panel p-3" data-testid="event-detail">
      <header className="flex items-center gap-2 mb-2">
        <span className="text-muted">
          <EventIcon ev={ev} />
        </span>
        <h3 className="font-mono text-[13px] truncate">{label.main}</h3>
        <button type="button" onClick={onClose} className="ml-auto text-muted hover:text-text" aria-label="Close event details">
          <IconCross />
        </button>
      </header>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 font-mono text-[12px]">
        <dt className="text-faint">run</dt>
        <dd>{run === 'failing' ? 'failing' : 'matched successful run'}</dd>
        <dt className="text-faint">t</dt>
        <dd>{fmtT(ev.t)} since page load</dd>
        <dt className="text-faint">event</dt>
        <dd>
          {ev.type} · {ev.id}
        </dd>
        {rows.map(([p, v]) => {
          const redacted = redactedPaths.has(prefix + p);
          return (
            <div key={p} className="contents">
              <dt className="text-faint truncate max-w-48">{p.replace(/^\./, '')}</dt>
              <dd className="break-all">
                {v}
                {redacted && (
                  <span className="ml-2 rounded border border-device/50 px-1 text-[10.5px] text-device font-sans" title="Replaced by deterministic redaction before this capsule left the reporter's browser">
                    redacted
                  </span>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
    </section>
  );
}
