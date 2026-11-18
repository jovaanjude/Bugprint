/**
 * Reporter panel (docs/DESIGN.md, "Reporter panel"). Framework-free DOM in a shadow root.
 * Flow: what happened (on-device steps or templates) -> what will be shared (redaction report, matched
 * run, the exact capsule) -> Approve & share. Nothing is uploaded before Approve.
 */
import { summarizeRedaction, templateSteps, type BugprintEvent, type Capsule, type DeviceInterpretation } from '@bugprint/core';

export type InterpretFn = (events: BugprintEvent[], onProgress: (fraction: number) => void) => Promise<DeviceInterpretation & { fallbackReason?: string }>;
export type UploadFn = (capsule: Capsule) => Promise<{ id: string; url?: string }>;

export type ReporterOptions = {
  /** On-device interpreter (ONLY_ON_DEVICE). Without it, steps come from templates. */
  interpret?: InterpretFn;
  /** Uploads the approved capsule. Without it, the reporter can only download the capsule. */
  upload?: UploadFn;
  /** Show the floating "Report a bug" button. */
  button?: boolean;
  /** Open the panel on an uncaught error. */
  openOnError?: boolean;
  /** Give up waiting for the on-device model after this long and use templates. */
  interpretTimeoutMs?: number;
};

type Host = {
  capsule(extra: { reporterNote?: string; interpretation?: DeviceInterpretation }): Capsule;
};

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
.fab { position: fixed; right: 16px; bottom: 16px; z-index: 2147483000; border: 0; border-radius: 999px; padding: 10px 14px;
  background: #1d2430; color: #fff; font-size: 13px; box-shadow: 0 6px 20px rgba(0,0,0,.18); cursor: pointer; }
.fab:hover { background: #2a3342; }
.fab:focus-visible, button:focus-visible, textarea:focus-visible, input:focus-visible, summary:focus-visible { outline: 2px solid #2f6fd6; outline-offset: 2px; }
.scrim { position: fixed; inset: 0; background: rgba(15,20,30,.25); z-index: 2147483001; }
.panel { position: fixed; top: 0; right: 0; bottom: 0; width: min(440px, 100vw); background: #fff; color: #1d2430; z-index: 2147483002;
  display: flex; flex-direction: column; box-shadow: -10px 0 40px rgba(0,0,0,.18); transform: translateX(0); transition: transform .22s ease-out; }
@media (prefers-reduced-motion: reduce) { .panel { transition: none; } }
header { display: flex; align-items: center; padding: 16px 18px 10px; }
h2 { font-size: 17px; margin: 0; font-weight: 600; }
.x { margin-left: auto; border: 0; background: none; font-size: 20px; line-height: 1; color: #5b6575; cursor: pointer; padding: 4px; }
.body { overflow-y: auto; padding: 0 18px 18px; flex: 1; }
section { border-top: 1px solid #eceef2; padding: 14px 0; }
h3 { font-size: 13px; margin: 0 0 8px; color: #5b6575; font-weight: 600; letter-spacing: .02em; }
.badge { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; border-radius: 999px; padding: 2px 8px; }
.badge.device { background: #fdf0d5; color: #7a4b00; }
.badge.template { background: #eef0f4; color: #3c4554; }
.badge.busy { background: #eef3fd; color: #1f4fa3; }
.muted { color: #5b6575; font-size: 12.5px; line-height: 1.45; }
textarea, input { width: 100%; border: 1px solid #d5d9e0; border-radius: 8px; padding: 8px 10px; font-size: 13.5px; color: #1d2430; background: #fff; }
textarea { min-height: 120px; resize: vertical; line-height: 1.5; }
.note { min-height: 64px; }
.row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.kv { font-size: 13px; line-height: 1.6; }
.kv b { font-weight: 600; }
details { margin-top: 8px; }
summary { cursor: pointer; font-size: 12.5px; color: #2f6fd6; }
pre { max-height: 220px; overflow: auto; background: #f6f7f9; border-radius: 8px; padding: 10px; font: 11.5px/1.45 ui-monospace, "Cascadia Code", monospace; white-space: pre-wrap; word-break: break-all; }
footer { border-top: 1px solid #eceef2; padding: 12px 18px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.btn { border-radius: 8px; padding: 9px 14px; font-size: 13.5px; cursor: pointer; border: 1px solid #d5d9e0; background: #fff; color: #1d2430; }
.btn.primary { background: #1d2430; color: #fff; border-color: #1d2430; }
.btn[disabled] { opacity: .55; cursor: default; }
.status { font-size: 12.5px; width: 100%; }
.ok { color: #1b6b3a; } .err { color: #a32020; }
.q { background: #f6f7f9; border-radius: 8px; padding: 10px; margin-top: 10px; }
.q label { display: block; font-size: 13px; margin-bottom: 6px; }
`;

function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: Array<Node | string>): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const c of children) el.append(c);
  return el;
}

export class ReporterPanel {
  private root: ShadowRoot;
  private hostEl: HTMLElement;
  private panel: HTMLElement | null = null;
  private opts: ReporterOptions;

  constructor(
    private host: Host,
    opts: ReporterOptions,
  ) {
    this.opts = { interpretTimeoutMs: 25_000, ...opts };
    this.hostEl = h('div', { 'data-bugprint-reporter': '' });
    this.root = this.hostEl.attachShadow({ mode: 'open' });
    this.root.append(h('style', {}, CSS));
    const mount = () => document.body.append(this.hostEl);
    if (document.body) mount();
    else document.addEventListener('DOMContentLoaded', mount, { once: true });
    if (opts.button) {
      const fab = h('button', { class: 'fab', type: 'button', 'data-testid': 'bugprint-report' }, 'Report a bug');
      fab.addEventListener('click', () => this.open());
      this.root.append(fab);
    }
  }

  get isOpen() {
    return !!this.panel;
  }

  close() {
    this.panel?.remove();
    this.root.querySelector('.scrim')?.remove();
    this.panel = null;
  }

  open() {
    if (this.panel) return;
    const events = () => this.host.capsule({}).failing.events;
    let capsule = this.host.capsule({});
    let interpretation: (DeviceInterpretation & { fallbackReason?: string }) | null = null;
    let edited = false;

    const scrim = h('div', { class: 'scrim' });
    scrim.addEventListener('click', () => this.close());
    const panel = h('div', { class: 'panel', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'bp-title', 'data-testid': 'bugprint-panel' });
    const close = h('button', { class: 'x', type: 'button', 'aria-label': 'Close' }, '×');
    close.addEventListener('click', () => this.close());
    panel.append(h('header', {}, h('h2', { id: 'bp-title' }, 'Report a problem'), close));

    // 1. What happened
    const badge = h('span', { class: 'badge busy', 'data-testid': 'bp-source' }, 'Reading what happened…');
    const steps = h('textarea', { 'aria-label': 'Steps to reproduce', 'data-testid': 'bp-steps' });
    const classLine = h('div', { class: 'muted' });
    const qBox = h('div', {});
    const why = h('div', { class: 'muted', 'data-testid': 'bp-why' });
    const s1 = h('section', {}, h('h3', {}, '1. What happened'), h('div', { class: 'row' }, badge), h('div', { style: 'height:8px' }), steps, classLine, why, qBox);

    // Note
    const note = h('textarea', { class: 'note', 'aria-label': 'Anything to add', placeholder: 'Optional: what did you expect to happen?', 'data-testid': 'bp-note' });
    const s2 = h('section', {}, h('h3', {}, '2. Anything to add?'), note);

    // 3. What will be shared
    const redLine = h('div', { class: 'kv', 'data-testid': 'bp-redaction' });
    const matchLine = h('div', { class: 'kv', 'data-testid': 'bp-match' });
    const sizeLine = h('div', { class: 'muted' });
    const pre = h('pre', { 'data-testid': 'bp-preview' });
    const s3 = h(
      'section',
      {},
      h('h3', {}, '3. What will be shared'),
      redLine,
      matchLine,
      sizeLine,
      h('p', { class: 'muted' }, 'Only this redacted capsule is shared, and only when you approve. Typed values, cookies and storage are never recorded.'),
      h('details', {}, h('summary', {}, 'See exactly what will be shared'), pre),
    );

    const body = h('div', { class: 'body' }, s1, s2, s3);
    const approve = h('button', { class: 'btn primary', type: 'button', 'data-testid': 'bp-approve' }, 'Approve & share');
    const download = h('button', { class: 'btn', type: 'button', 'data-testid': 'bp-download' }, 'Download');
    const cancel = h('button', { class: 'btn', type: 'button' }, 'Cancel');
    const status = h('div', { class: 'status', role: 'status', 'data-testid': 'bp-status' });
    if (!this.opts.upload) {
      approve.setAttribute('disabled', '');
      approve.title = 'Sharing is not configured for this app; download the capsule instead';
    }
    panel.append(body, h('footer', {}, approve, download, cancel, status));
    cancel.addEventListener('click', () => this.close());

    const qInput = h('input', { type: 'text', 'data-testid': 'bp-answer' });

    const rebuild = () => {
      const stepList = steps.value
        .split('\n')
        .map((l) => l.replace(/^\s*\d+[.)]\s*/, '').trim())
        .filter(Boolean);
      const answer = qInput.value.trim();
      const noteText = [note.value.trim(), interpretation?.question && answer ? `Q: ${interpretation.question} A: ${answer}` : ''].filter(Boolean).join('\n');
      const interp: DeviceInterpretation | undefined = interpretation
        ? {
            steps: stepList,
            failureClass: interpretation.failureClass,
            question: interpretation.question,
            source: interpretation.source,
            ...(interpretation.sdkInferenceSource ? { sdkInferenceSource: interpretation.sdkInferenceSource } : {}),
            latencyMs: interpretation.latencyMs,
            ...(edited ? { editedByReporter: true } : {}),
          }
        : undefined;
      capsule = this.host.capsule({ ...(noteText ? { reporterNote: noteText } : {}), ...(interp ? { interpretation: interp } : {}) });
      redLine.replaceChildren(h('b', {}, 'Redaction: '), summarizeRedaction(capsule.redaction));
      matchLine.replaceChildren(
        h('b', {}, 'Matched successful run: '),
        capsule.baseline
          ? `found in this browser's history (similarity ${capsule.baseline.similarity?.toFixed(2) ?? 'n/a'})`
          : `none (${capsule.baselineNote ?? 'not available'})`,
      );
      const json = JSON.stringify(capsule, null, 2);
      sizeLine.textContent = `${capsule.failing.events.length} events from this page${capsule.baseline ? ` and ${capsule.baseline.events.length} from the matched run` : ''} · ${(json.length / 1024).toFixed(1)} KB`;
      pre.textContent = json;
    };
    let t: ReturnType<typeof setTimeout> | undefined;
    const soon = () => {
      clearTimeout(t);
      t = setTimeout(rebuild, 250);
    };
    steps.addEventListener('input', () => {
      edited = true;
      soon();
    });
    note.addEventListener('input', soon);
    qInput.addEventListener('input', soon);

    const showInterpretation = (r: DeviceInterpretation & { fallbackReason?: string }) => {
      interpretation = r;
      steps.value = r.steps.map((s, i) => `${i + 1}. ${s}`).join('\n');
      classLine.textContent = `Failure type: ${r.failureClass}`;
      if (r.source === 'device') {
        badge.className = 'badge device';
        badge.textContent = `On-device AI${r.sdkInferenceSource ? ` (${r.sdkInferenceSource})` : ''} · ${r.latencyMs} ms`;
        why.textContent = 'Written by Gemini Nano on this device. You can edit the steps.';
      } else {
        badge.className = 'badge template';
        badge.textContent = 'Steps generated from events';
        why.textContent = `On-device AI unavailable, steps generated from events${r.fallbackReason ? ` (${r.fallbackReason})` : ''}. Nothing was sent to a cloud model.`;
      }
      qBox.replaceChildren();
      if (r.question) qBox.append(h('div', { class: 'q' }, h('label', {}, r.question), qInput));
      rebuild();
    };

    const templateResult = (reason: string): DeviceInterpretation & { fallbackReason?: string } => {
      const sig = capsule.failureSignature.kind;
      return {
        steps: templateSteps(events()),
        failureClass: sig === 'stuck' ? 'stuck-ui' : sig === 'http-status' ? 'http-error' : sig === 'console-error' || sig === 'uncaught' ? 'client-error' : 'unknown',
        question: '',
        source: 'template',
        latencyMs: 0,
        fallbackReason: reason,
      };
    };

    approve.addEventListener('click', async () => {
      if (!this.opts.upload) return;
      clearTimeout(t);
      rebuild(); // share exactly what is shown
      approve.setAttribute('disabled', '');
      status.className = 'status';
      status.textContent = 'Sharing…';
      try {
        const r = await this.opts.upload(capsule);
        status.className = 'status ok';
        status.replaceChildren(`Shared. Reference ${r.id}.`, ...(r.url ? [' ', h('a', { href: r.url, target: '_blank', rel: 'noreferrer' }, 'Open in console')] : []));
      } catch (e) {
        approve.removeAttribute('disabled');
        status.className = 'status err';
        status.textContent = `Could not share: ${(e as Error).message}. You can download the capsule instead.`;
      }
    });
    download.addEventListener('click', () => {
      clearTimeout(t);
      rebuild();
      const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(capsule, null, 2)], { type: 'application/json' })), download: `${capsule.id}.json` });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });

    this.root.append(scrim, panel);
    this.panel = panel;
    rebuild();
    steps.value = templateSteps(events()).map((s, i) => `${i + 1}. ${s}`).join('\n');
    close.focus();

    if (!this.opts.interpret) {
      showInterpretation(templateResult('no on-device interpreter configured'));
      return;
    }
    const timeout = new Promise<never>((_, rej) => setTimeout(() => rej(new Error('on-device model not ready in time')), this.opts.interpretTimeoutMs));
    const run = this.opts.interpret(capsule.failing.events, (f) => {
      if (f < 1 && !interpretation) {
        badge.className = 'badge busy';
        badge.textContent = `Preparing on-device model… ${Math.round(f * 100)}%`;
      }
    });
    Promise.race([run, timeout])
      .catch((e: Error) => templateResult(e.message))
      .then((r) => this.panel === panel && showInterpretation(r));
  }
}
