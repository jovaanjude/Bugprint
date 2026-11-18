import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { classifyKey, redact, summarizeRedaction } from '../src';

const CORPUS = join(__dirname, '../../../eval/redaction-corpus');
type Fixture = { name: string; input: unknown; secrets: string[]; mustKeep?: string[] };
const fixtures: Array<[string, Fixture]> = readdirSync(CORPUS)
  .filter((f) => f.endsWith('.json'))
  .map((f) => [f, JSON.parse(readFileSync(join(CORPUS, f), 'utf8')) as Fixture]);

describe('redaction corpus (gate: zero leaks)', () => {
  it('has fixtures', () => expect(fixtures.length).toBeGreaterThanOrEqual(5));

  for (const [file, fx] of fixtures) {
    it(`${file}: ${fx.name}`, () => {
      const { value, report } = redact(fx.input, { salt: 'test-salt' });
      const out = JSON.stringify(value);
      const lower = out.toLowerCase();
      const leaks = fx.secrets.filter((s) => lower.includes(s.toLowerCase()));
      expect(leaks, `leaked: ${leaks.join(' | ')}`).toEqual([]);
      for (const keep of fx.mustKeep ?? []) expect(out).toContain(keep);
      expect(report.total).toBeGreaterThan(0);
      expect(report.paths.length).toBeGreaterThan(0);
    });
  }
});

describe('format-preserving fakes', () => {
  const { value } = redact(
    {
      resBody: { email: 'a@b.co', card: '4111 1111 1111 1111', phone: '+91 98765 43210', orderId: 'ord_abc123', again: 'mail a@b.co' },
      reqBody: { orderId: 'ord_abc123' },
    },
    { salt: 's' },
  ) as { value: { resBody: Record<string, string>; reqBody: Record<string, string> } };

  it('keeps shapes replayable', () => {
    expect(value.resBody.email).toBe('user1@example.test');
    expect(value.resBody.card).toBe('4242 4242 4242 4242');
    expect(value.resBody.phone).toBe('+10000000001');
    expect(value.resBody.orderId).toMatch(/^ord_[0-9a-f]{10}$/);
  });
  it('keeps equality across events (same value, same fake)', () => {
    expect(value.reqBody.orderId).toBe(value.resBody.orderId);
    expect(value.resBody.again).toBe('mail user1@example.test');
  });
  it('salted per capsule: a different salt gives a different id hash', () => {
    const other = redact({ reqBody: { orderId: 'ord_abc123' } }, { salt: 'other' }).value as { reqBody: { orderId: string } };
    expect(other.reqBody.orderId).not.toBe(value.reqBody.orderId);
  });
  it('does not apply key rules outside app payloads (event fields named "name" survive)', () => {
    const { value: v } = redact({ type: 'mark', name: 'checkout:pending' }, { salt: 's' });
    expect(v).toEqual({ type: 'mark', name: 'checkout:pending' });
  });
});

describe('classifyKey', () => {
  it.each([
    ['cardholderName', 'name'],
    ['productName', null],
    ['billingAddress', 'address'],
    ['refresh_token', 'secret'],
    ['apiKey', 'secret'],
    ['orderId', 'identifier'],
    ['total', null],
    ['qty', null],
  ])('%s -> %s', (k, cat) => expect(classifyKey(k)).toBe(cat));
});

it('summarizes the report', () => {
  const { report } = redact({ reqBody: { email: 'a@b.co', password: 'x', orderId: 'ord_1234' } }, { salt: 's' });
  expect(summarizeRedaction(report)).toBe('3 values redacted: 1 email, 1 secrets, 1 ids');
});

it('keeps catalog item names but redacts personal names', () => {
  const { value } = redact(
    { resBody: { items: [{ productId: 1, name: 'Field Notebook', price: 1499 }], shipping: { name: 'Ravi Kumar', line1: '1 Road' } } },
    { salt: 's' },
  ) as { value: { resBody: { items: { name: string }[]; shipping: { name: string } } } };
  expect(value.resBody.items[0]!.name).toBe('Field Notebook');
  expect(value.resBody.shipping.name).toBe('Person 1');
});

it('does not hash labels that only look like id prefixes', () => {
  const { value } = redact({ label: 'cart_loaded', id2: 'see cart_9f2k1x' }, { salt: 's' }) as { value: { label: string; id2: string } };
  expect(value.label).toBe('cart_loaded');
  expect(value.id2).not.toContain('9f2k1x');
});
