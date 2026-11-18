/**
 * M0 check page (#/dev/nano): one ONLY_ON_DEVICE Firebase AI Logic call that turns the last 20
 * captured events into numbered steps, showing the inference source exactly as the SDK reports it.
 * This becomes the reporter panel's interpreter in M3.
 */
import { useState } from 'react';
import { bugprint } from '@bugprint/sdk';
import { compressEvents, formatLine } from '@bugprint/core';
import {
  buildInterpreterPrompt,
  firebaseConfigFromEnv,
  getBugprintAI,
  interpretIncident,
  makeInterpreterModel,
  prepareDeviceModel,
  type InterpreterResult,
} from '@bugprint/ai';

const config = firebaseConfigFromEnv(import.meta.env as Record<string, string | undefined>);

export function NanoCheck() {
  const [progress, setProgress] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<InterpreterResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const events = bugprint.events().slice(-20);

  async function run() {
    if (!config) return;
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      const { ai } = getBugprintAI(config);
      const model = makeInterpreterModel(ai);
      await prepareDeviceModel(model, (v) => setProgress(v)); // user gesture: may start the download
      setResult(await interpretIncident(model, events));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 max-w-2xl">
      <h1 className="font-medium">On-device interpreter check (M0)</h1>
      <p className="text-sm text-black/60">
        Mode <code>ONLY_ON_DEVICE</code>. Input: the last {events.length} events from this tab. If Gemini Nano is unavailable the
        result comes from templates and nothing is sent to the cloud.
      </p>
      {!config && (
        <p className="text-sm rounded-lg bg-red-50 text-red-900 p-3">Firebase config missing. Copy .env.example to .env and fill it in.</p>
      )}
      <details className="text-xs">
        <summary className="cursor-pointer">Events sent to the model ({buildInterpreterPrompt(events).length} prompt chars)</summary>
        <pre className="mt-2 p-3 bg-white border border-black/10 rounded-lg overflow-x-auto">
          {compressEvents(events).map(formatLine).join('\n') || '(none yet: use the shop first)'}
        </pre>
      </details>
      <button
        onClick={run}
        disabled={!config || busy || events.length === 0}
        className="rounded-lg bg-accent text-white text-sm px-4 py-2 disabled:opacity-50"
        data-testid="run-nano"
      >
        {busy ? 'Running…' : 'Interpret events on device'}
      </button>
      {progress !== null && progress < 1 && <p className="text-sm">Model download: {Math.round(progress * 100)}%</p>}
      {error && <p className="text-sm text-red-700">{error}</p>}
      {result && (
        <div className="rounded-xl bg-white border border-black/10 p-4 space-y-2 text-sm" data-testid="nano-result">
          <div className="flex flex-wrap gap-2 items-center">
            <span className={`rounded-full px-2 py-0.5 text-xs ${result.source === 'device' ? 'bg-amber-200 text-amber-950' : 'bg-gray-200'}`}>
              {result.source === 'device' ? 'On device' : 'Templates (no AI)'}
            </span>
            <span className="text-xs text-black/60">
              SDK response.inferenceSource: <code>{result.sdkInferenceSource ?? 'not reported'}</code> · {result.latencyMs} ms ·{' '}
              {result.promptChars} chars
            </span>
          </div>
          {result.fallbackReason && <p className="text-xs text-black/60">Fallback reason: {result.fallbackReason}</p>}
          <ol className="list-decimal pl-5">
            {result.steps.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ol>
          <p>
            Failure class: <code>{result.failureClass}</code>
          </p>
          {result.question && <p>Question: {result.question}</p>}
        </div>
      )}
    </div>
  );
}
