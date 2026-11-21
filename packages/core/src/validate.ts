/** Runtime schema validation for capsules (they cross trust boundaries: upload, CLI input). */
import type { Capsule } from './capsule';

const EVENT_TYPES = new Set(['click', 'input', 'submit', 'key', 'longtask', 'nav', 'request', 'mark', 'flow', 'outcome', 'error', 'stuck', 'state']);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function validateSelectors(s: unknown, p: string, errs: string[]) {
  if (!isObj(s) || !isStr(s.css)) errs.push(`${p}.selectors: css required`);
}

function validateEvent(e: unknown, p: string, errs: string[]) {
  if (!isObj(e)) return errs.push(`${p}: not an object`);
  if (!isStr(e.id)) errs.push(`${p}.id: string required`);
  if (!isNum(e.t)) errs.push(`${p}.t: number required`);
  if (!isStr(e.type) || !EVENT_TYPES.has(e.type)) return errs.push(`${p}.type: unknown "${String(e.type)}"`);
  switch (e.type) {
    case 'click':
    case 'submit':
    case 'key':
      validateSelectors(e.selectors, p, errs);
      break;
    case 'input':
      validateSelectors(e.selectors, p, errs);
      if (!isNum(e.valueLength)) errs.push(`${p}.valueLength: number required`);
      if ('value' in e) errs.push(`${p}: input events must never carry a value`);
      break;
    case 'request':
      if (!isStr(e.method) || !isStr(e.path) || !isStr(e.requestId)) errs.push(`${p}: method, path, requestId required`);
      if (e.status !== undefined && !isNum(e.status)) errs.push(`${p}.status: number`);
      if ('headers' in e) errs.push(`${p}: headers must never be captured`);
      break;
    case 'nav':
      if (!isStr(e.route)) errs.push(`${p}.route: string required`);
      break;
    case 'mark':
    case 'flow':
      if (!isStr(e.name)) errs.push(`${p}.name: string required`);
      break;
    case 'outcome':
      if (e.outcome !== 'success' && e.outcome !== 'failure') errs.push(`${p}.outcome invalid`);
      break;
    case 'error':
      if (!isStr(e.message)) errs.push(`${p}.message: string required`);
      break;
    case 'stuck':
      if (!isStr(e.mark)) errs.push(`${p}.mark: string required`);
      break;
    case 'state':
      if (!isStr(e.key)) errs.push(`${p}.key: string required`);
      break;
  }
}

function validateRun(r: unknown, p: string, errs: string[]) {
  if (!isObj(r)) return errs.push(`${p}: run required`);
  if (!isStr(r.flow)) errs.push(`${p}.flow: string required`);
  if (r.outcome !== 'success' && r.outcome !== 'failure') errs.push(`${p}.outcome invalid`);
  if (!isNum(r.t0)) errs.push(`${p}.t0: number required`);
  if (!Array.isArray(r.events)) return errs.push(`${p}.events: array required`);
  r.events.forEach((e, i) => validateEvent(e, `${p}.events[${i}]`, errs));
}

export function validateCapsule(c: unknown): { ok: true; capsule: Capsule } | { ok: false; errors: string[] } {
  const errs: string[] = [];
  if (!isObj(c)) return { ok: false, errors: ['capsule: not an object'] };
  if (c.version !== 1) errs.push('version: must be 1');
  if (!isStr(c.id)) errs.push('id: string required');
  if (!isObj(c.app) || !isStr(c.app.appId)) errs.push('app.appId: string required');
  if (!isObj(c.env) || !isStr(c.env.browser) || !isStr(c.env.os) || !Array.isArray(c.env.viewport) || !isStr(c.env.locale))
    errs.push('env: browser, os, viewport, locale required');
  validateRun(c.failing, 'failing', errs);
  if (c.baseline !== undefined) {
    validateRun(c.baseline, 'baseline', errs);
    if (isObj(c.baseline) && c.baseline.source !== 'local-buffer' && c.baseline.source !== 'team-library') errs.push('baseline.source invalid');
  }
  const fs = c.failureSignature;
  if (!isObj(fs)) errs.push('failureSignature: required');
  else if (fs.kind === 'console-error') !isStr(fs.pattern) && errs.push('failureSignature.pattern required');
  else if (fs.kind === 'http-status') (!isStr(fs.method) || !isStr(fs.path) || !isNum(fs.status)) && errs.push('failureSignature: method, path, status required');
  else if (fs.kind === 'stuck') !isStr(fs.mark) && errs.push('failureSignature.mark required');
  else if (fs.kind === 'uncaught') !isStr(fs.messagePattern) && errs.push('failureSignature.messagePattern required');
  else if (fs.kind === 'duplicate-request') (!isStr(fs.method) || !isStr(fs.path) || !isNum(fs.count)) && errs.push('failureSignature: method, path, count required');
  else if (fs.kind !== 'reported') errs.push(`failureSignature.kind unknown "${String(fs.kind)}"`);
  const rr = c.redaction;
  if (!isObj(rr) || !isStr(rr.rulesetVersion) || !isObj(rr.counts) || !isNum(rr.total) || !Array.isArray(rr.paths)) errs.push('redaction: report required');
  return errs.length ? { ok: false, errors: errs } : { ok: true, capsule: c as unknown as Capsule };
}
