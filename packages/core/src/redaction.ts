/**
 * Deterministic redaction (docs/ARCHITECTURE.md, "Redaction"). Runs in the capturing browser before a
 * capsule is stored, shown, sent to any model, or shared. Never delegated to an LLM.
 *
 * 1. Headers are never captured (SDK), so there is nothing to drop here.
 * 2. Payload keys on the denylist -> format-preserving fakes, so replayed responses still work.
 * 3. Regex pass over every string: emails, phones, Luhn-valid cards, JWTs, bearer tokens, long
 *    hex/base64 secrets, Aadhaar, PAN, UPI ids.
 * 4. String identifiers (id keys, prefixed ids like ord_xxx) -> salted hash per capsule, so equality
 *    across events survives but values do not. Numeric ids are kept (catalog ids drive selectors).
 * 5. A RedactionReport: counts per rule, affected paths, ruleset version.
 */
import type { RedactionReport } from './capsule';

export const REDACTION_RULESET_VERSION = '1.0.0';

type Category =
  | 'secret'
  | 'card'
  | 'cvv'
  | 'email'
  | 'phone'
  | 'address'
  | 'name'
  | 'dob'
  | 'otp'
  | 'upi'
  | 'aadhaar'
  | 'pan'
  | 'iban'
  | 'account';

const KEY_WORDS: Record<string, Category> = {
  password: 'secret', passwd: 'secret', pwd: 'secret', passcode: 'secret', token: 'secret', secret: 'secret',
  auth: 'secret', authorization: 'secret', apikey: 'secret', credential: 'secret', credentials: 'secret', session: 'secret', cookie: 'secret',
  card: 'card', cardnumber: 'card', ccnum: 'card', cc: 'card',
  cvv: 'cvv', cvc: 'cvv', csc: 'cvv',
  email: 'email', mail: 'email',
  phone: 'phone', mobile: 'phone', tel: 'phone', telephone: 'phone', msisdn: 'phone',
  address: 'address', street: 'address', line1: 'address', line2: 'address', address1: 'address', address2: 'address', addr: 'address', postcode: 'address', zip: 'address', pincode: 'address',
  name: 'name', username: 'name', firstname: 'name', lastname: 'name', fullname: 'name', surname: 'name', cardholder: 'name',
  dob: 'dob', birthdate: 'dob', birthday: 'dob',
  otp: 'otp', pin: 'otp',
  upi: 'upi', vpa: 'upi',
  aadhaar: 'aadhaar', aadhar: 'aadhaar',
  pan: 'pan',
  iban: 'iban',
  account: 'account', accountnumber: 'account',
};
/** Sibling keys that mark an object as a catalog item, whose "name" is not personal ({ name, price, productId }). */
const CATALOG_SIBLINGS = new Set(['price', 'productid', 'sku', 'qty', 'quantity', 'category', 'unitprice', 'stock']);
/** Words that make a "name" key non-personal (productName, fileName, ...). */
const SAFE_NAME_CONTEXT = new Set(['product', 'item', 'file', 'flow', 'event', 'app', 'route', 'mark', 'class', 'type', 'host', 'step', 'field', 'test', 'brand', 'category', 'display_type']);

export function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function classifyKey(key: string): Category | 'identifier' | null {
  const words = keyWords(key);
  const joined = words.join('');
  if (KEY_WORDS[joined] && !(KEY_WORDS[joined] === 'name' && words.some((w) => SAFE_NAME_CONTEXT.has(w)))) return KEY_WORDS[joined];
  for (const w of words) {
    const cat = KEY_WORDS[w];
    if (!cat) continue;
    if (cat === 'name' && words.some((x) => SAFE_NAME_CONTEXT.has(x))) continue;
    return cat;
  }
  if (['id', 'uuid', 'guid'].includes(words[words.length - 1] ?? '')) return 'identifier';
  return null;
}

// ---------- hashing (sync, dependency-free; salt is random per capsule and never stored) ----------
function cyrb53(str: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

// ---------- format-preserving fakes ----------
const FAKE_JWT = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJyZWRhY3RlZCJ9.';
const FAKE_CARD_DIGITS = '4242424242424242';

function luhnOk(digits: string): boolean {
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

/** Replace the digits of `original` with `digits` (cycled), keeping separators. */
function reshapeDigits(original: string, digits: string): string {
  let i = 0;
  return original.replace(/\d/g, () => digits[i++ % digits.length]!);
}

// ---------- regex rules (order matters) ----------
type RegexRule = { rule: string; re: RegExp; skip?: (m: string) => boolean; valid?: (m: string) => boolean; cat: Category | 'jwt' | 'bearer' | 'hex' | 'b64' | 'identifier' };
const REGEX_RULES: RegexRule[] = [
  { rule: 'jwt', re: /\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]*/g, cat: 'jwt', skip: (m) => m === FAKE_JWT },
  { rule: 'bearer', re: /\bBearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi, cat: 'bearer', skip: (m) => /Bearer redacted$/i.test(m) },
  { rule: 'upi', re: /\b[A-Za-z0-9._-]{2,}@(?:upi|ybl|okaxis|oksbi|okhdfcbank|okicici|paytm|ibl|axl|apl)\b/gi, cat: 'upi', skip: (m) => /^user\d+@upi$/.test(m) },
  { rule: 'email', re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, cat: 'email', skip: (m) => /@example\.test$/i.test(m) },
  {
    rule: 'card',
    re: /(?<![\d.])\d(?:[ -]?\d){12,18}(?![\d.])/g,
    cat: 'card',
    valid: (m) => luhnOk(m.replace(/\D/g, '')),
    skip: (m) => m.replace(/\D/g, '') === FAKE_CARD_DIGITS,
  },
  { rule: 'aadhaar', re: /(?<![\d.])[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}(?![\d.])/g, cat: 'aadhaar' },
  { rule: 'pan', re: /\b[A-Z]{3}[PCHFATBLJG][A-Z]\d{4}[A-Z]\b/g, cat: 'pan', skip: (m) => m === 'AAAPA0000A' },
  {
    rule: 'phone',
    re: /(?<![\w.+])(?:\+\d{1,3}[ -]?\d{2,5}[ -]?\d{3,5}[ -]?\d{0,5}|\(\d{3}\)\s?\d{3}-\d{4}|\d{3}-\d{3}-\d{4}|[6-9]\d{9})(?![\w])/g,
    cat: 'phone',
    skip: (m) => /^\+1000000\d{4}$/.test(m),
    valid: (m) => m.replace(/\D/g, '').length >= 9,
  },
  { rule: 'iban', re: /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, cat: 'iban', skip: (m) => m.startsWith('XX00TEST') },
  { rule: 'identifier', re: /\b(?:ord|order|usr|user|cus|cust|acct|sess|cart|txn|pay)_(?=[A-Za-z]*\d)[A-Za-z0-9]{4,}\b/g, cat: 'identifier' },
  { rule: 'hex-secret', re: /\b[a-fA-F0-9]{32,}\b/g, cat: 'hex', skip: (m) => /^0+$/.test(m) },
  {
    rule: 'base64-secret',
    re: /(?<![A-Za-z0-9+/_-])[A-Za-z0-9+/_-]{40,}={0,2}/g,
    cat: 'b64',
    valid: (m) => /\d/.test(m) && /[a-zA-Z]/.test(m) && !m.includes('/src/'),
  },
];

class Redactor {
  counts: Record<string, number> = {};
  paths = new Set<string>();
  private fakes = new Map<string, string>();
  private seq: Record<string, number> = {};
  constructor(private salt: string) {}

  private hit(rule: string, path: string) {
    this.counts[rule] = (this.counts[rule] ?? 0) + 1;
    this.paths.add(path);
  }

  private nth(cat: string, original: string): number {
    const key = `${cat}\u0000${original}`;
    const prev = this.fakes.get(key);
    if (prev) return Number(prev);
    const n = (this.seq[cat] = (this.seq[cat] ?? 0) + 1);
    this.fakes.set(key, String(n));
    return n;
  }

  hashId(original: string): string {
    const prefix = /^([A-Za-z]+[_-])/.exec(original)?.[1] ?? 'id_';
    return prefix + cyrb53(original, cyrb53(this.salt)).toString(16).padStart(14, '0').slice(0, 10);
  }

  fakeString(cat: RegexRule['cat'], s: string): string {
    switch (cat) {
      case 'email':
        return `user${this.nth('email', s.toLowerCase())}@example.test`;
      case 'phone':
        return `+1${String(this.nth('phone', s.replace(/\D/g, ''))).padStart(10, '0')}`;
      case 'card':
        return /\D/.test(s) ? reshapeDigits(s, FAKE_CARD_DIGITS) : FAKE_CARD_DIGITS.slice(0, Math.max(13, Math.min(16, s.length)));
      case 'cvv':
      case 'otp':
      case 'account':
      case 'aadhaar':
        return /\d/.test(s) ? s.replace(/\d/g, '0') : '0'.repeat(Math.max(3, s.length));
      case 'name':
        return `Person ${this.nth('name', s)}`;
      case 'address':
        return `${this.nth('address', s)} Example Street`;
      case 'dob':
        return '1970-01-01';
      case 'upi':
        return `user${this.nth('upi', s.toLowerCase())}@upi`;
      case 'pan':
        return 'AAAPA0000A';
      case 'iban':
        return 'XX00TEST' + '0'.repeat(Math.max(0, s.replace(/\s/g, '').length - 8));
      case 'jwt':
        return FAKE_JWT;
      case 'bearer':
        return 'Bearer redacted';
      case 'hex':
        return '0'.repeat(s.length);
      case 'identifier':
        return this.hashId(s);
      case 'secret':
        return /^eyJ/.test(s) ? FAKE_JWT : `redacted-secret-${this.nth('secret', s)}`;
      case 'b64':
      default:
        return `redacted-secret-${this.nth('secret', s)}`;
    }
  }

  /** Regex pass over one string. */
  scrub(s: string, path: string): string {
    let out = s;
    for (const r of REGEX_RULES) {
      out = out.replace(r.re, (m) => {
        if (r.skip?.(m) || (r.valid && !r.valid(m))) return m;
        this.hit(r.rule, path);
        return this.fakeString(r.cat, m);
      });
    }
    return out;
  }

  /** Value under a denylisted key: whole value replaced (recursing into objects). */
  byKey(v: unknown, cat: Category, path: string): unknown {
    if (v === null || v === undefined || typeof v === 'boolean') return v;
    if (Array.isArray(v)) return v.map((x, i) => this.byKey(x, cat, `${path}[${i}]`));
    if (typeof v === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        const inner = classifyKey(k);
        o[k] = this.byKey(x, inner && inner !== 'identifier' ? inner : cat, `${path}.${k}`);
      }
      return o;
    }
    this.hit(`key:${cat}`, path);
    if (typeof v === 'number') {
      if (cat === 'card') return Number(FAKE_CARD_DIGITS);
      return 0;
    }
    return this.fakeString(cat, String(v));
  }

  /** Walk any value. `payload` = inside an app-provided body/state, where key rules apply. */
  walk(v: unknown, path: string, payload: boolean): unknown {
    if (typeof v === 'string') return this.scrub(v, path);
    if (v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map((x, i) => this.walk(x, `${path}[${i}]`, payload));
    const src = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    const catalogItem = payload && Object.keys(src).some((k) => CATALOG_SIBLINGS.has(k.toLowerCase().replace(/[^a-z]/g, '')));
    for (const [k, x] of Object.entries(src)) {
      const p = path ? `${path}.${k}` : k;
      if (payload) {
        let cls = classifyKey(k);
        if (cls === 'name' && catalogItem) cls = null;
        if (cls === 'identifier') {
          if (typeof x === 'string' && x.length > 0) {
            this.hit('identifier', p);
            out[k] = this.hashId(x);
          } else out[k] = this.walk(x, p, true);
          continue;
        }
        if (cls) {
          out[k] = this.byKey(x, cls, p);
          continue;
        }
      }
      const enterPayload = payload || k === 'reqBody' || k === 'resBody' || (k === 'value' && src.type === 'state');
      out[k] = this.walk(x, p, enterPayload);
    }
    return out;
  }
}

export type RedactOptions = { salt: string };

/** Redact any capsule-shaped value. Returns a new value; the input is not modified. */
export function redact<T>(value: T, opts: RedactOptions): { value: T; report: RedactionReport } {
  const r = new Redactor(opts.salt);
  const out = r.walk(value, '', false) as T;
  const total = Object.values(r.counts).reduce((a, b) => a + b, 0);
  return { value: out, report: { rulesetVersion: REDACTION_RULESET_VERSION, counts: r.counts, total, paths: [...r.paths] } };
}

/** One-line human summary for the reporter panel, e.g. "12 values redacted: 3 emails, 1 card, 8 ids". */
export function summarizeRedaction(report: RedactionReport): string {
  if (report.total === 0) return 'No sensitive values found';
  const byLabel: Record<string, number> = {};
  for (const [rule, n] of Object.entries(report.counts)) {
    const base = rule.replace(/^key:/, '');
    const label =
      base === 'identifier' ? 'ids' : base === 'secret' || base === 'jwt' || base === 'bearer' || base.endsWith('-secret') ? 'secrets' : base;
    byLabel[label] = (byLabel[label] ?? 0) + n;
  }
  const PLURAL: Record<string, [string, string]> = {
    ids: ['id', 'ids'],
    secrets: ['secret', 'secrets'],
    address: ['address', 'addresses'],
    dob: ['date of birth', 'dates of birth'],
    otp: ['one-time code', 'one-time codes'],
    upi: ['UPI id', 'UPI ids'],
    pan: ['PAN', 'PANs'],
    iban: ['IBAN', 'IBANs'],
    aadhaar: ['Aadhaar number', 'Aadhaar numbers'],
    cvv: ['CVV', 'CVVs'],
  };
  const parts = Object.entries(byLabel)
    .sort((a, b) => b[1] - a[1])
    .map(([l, n]) => {
      const [one, many] = PLURAL[l] ?? [l, `${l}s`];
      return `${n} ${n === 1 ? one : many}`;
    });
  return `${report.total} value${report.total === 1 ? '' : 's'} redacted: ${parts.join(', ')}`;
}
