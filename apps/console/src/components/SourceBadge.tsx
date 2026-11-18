/** Where an AI result ran, exactly as the SDK reported it (docs hard rule 5). */
export function SourceBadge(props: { source: 'device' | 'cloud' | 'unreported' | 'template'; reduced?: boolean; latencyMs?: number; model?: string; sdk?: string }) {
  const { source } = props;
  const cls =
    source === 'cloud' ? 'border-cloud/60 text-cloud' : source === 'device' ? 'border-device/60 text-device' : 'border-line-strong text-muted';
  const label =
    source === 'cloud' ? 'Cloud' : source === 'device' ? (props.reduced ? 'Device, reduced context' : 'On device') : source === 'template' ? 'Templates (no AI)' : 'Source not reported';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11.5px] ${cls}`} data-testid="source-badge" title={props.sdk ? `response.inferenceSource = ${props.sdk}` : 'The SDK did not report an inference source'}>
      <span className={`size-1.5 rounded-full ${source === 'cloud' ? 'bg-cloud' : source === 'device' ? 'bg-device' : 'bg-matched'}`} aria-hidden />
      {label}
      {props.model ? <span className="text-faint">· {props.model}</span> : null}
      {props.latencyMs !== undefined ? <span className="text-faint">· {props.latencyMs} ms</span> : null}
    </span>
  );
}
