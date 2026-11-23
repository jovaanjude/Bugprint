import { describeTarget, type BugprintEvent } from './events';

/** Non-AI numbered steps built straight from events. Used when the on-device model is unavailable. */
export function templateSteps(events: BugprintEvent[]): string[] {
  const steps: string[] = [];
  let lastClick: { target: string; t: number } | undefined;
  for (const e of events) {
    switch (e.type) {
      case 'nav':
        steps.push(`Opened ${e.route}`);
        break;
      case 'click': {
        const target = describeTarget(e.selectors);
        const label = e.selectors.name ? `"${e.selectors.name}"` : target;
        if (lastClick && lastClick.target === target && e.t - lastClick.t < 1000) {
          steps.push(`Clicked ${label} again ${Math.round(e.t - lastClick.t)} ms later`);
        } else {
          steps.push(`Clicked ${label}`);
        }
        lastClick = { target, t: e.t };
        break;
      }
      case 'input': {
        // Never the value (it is not captured): only which field was filled in.
        const step = `Typed into ${e.selectors.name ? `"${e.selectors.name}"` : describeTarget(e.selectors)}`;
        if (steps[steps.length - 1] !== step) steps.push(step);
        break;
      }
      case 'request':
        if (e.status === undefined) steps.push(`${e.method} ${e.path} never returned`);
        else if (e.status >= 400 || e.status === 0) steps.push(`${e.method} ${e.path} returned ${e.status || 'a network error'}`);
        break;
      case 'error':
        steps.push(`Error: ${e.message.slice(0, 120)}`);
        break;
      case 'stuck':
        steps.push(`Page stayed on "${e.mark}" for ${Math.round(e.waitedMs / 1000)} s`);
        break;
      case 'outcome':
        if (e.outcome === 'failure') steps.push(`Flow failed: ${e.label}`);
        break;
    }
  }
  return steps;
}
