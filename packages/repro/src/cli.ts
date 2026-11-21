/**
 * bugprint CLI.
 *   bugprint repro <capsule.json> --base-url <url> [--mode reproduce|regression] [--runs 5] [--headed] [--workers 1]
 * Prints REPRODUCED (k/n runs) or NOT REPRODUCED with the reason. --runs exposes flakiness honestly.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateCapsule } from '@bugprint/core';
import { generateSpec, specFileName, describeSignature, type ReproMode } from './generate';

const PKG = resolve(dirname(fileURLToPath(import.meta.url)), '..');

type Args = { cmd?: string; target?: string; baseUrl: string; mode: ReproMode; runs: number; headed: boolean; workers: number; out?: string; storageState?: string };

function parseArgs(argv: string[]): Args {
  const a: Args = { baseUrl: 'http://localhost:5173', mode: 'reproduce', runs: 1, headed: false, workers: 1 };
  const pos: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i]!;
    if (x === '--base-url') a.baseUrl = argv[++i]!;
    else if (x === '--mode') a.mode = argv[++i] as ReproMode;
    else if (x === '--runs') a.runs = Math.max(1, Number(argv[++i]));
    else if (x === '--workers') a.workers = Math.max(1, Number(argv[++i]));
    else if (x === '--headed') a.headed = true;
    else if (x === '--out') a.out = argv[++i];
    else if (x === '--storage-state') a.storageState = resolve(argv[++i]!);
    else pos.push(x);
  }
  a.cmd = pos[0];
  a.target = pos[1];
  return a;
}

type PwResult = { status: string; error?: { message?: string } };
type PwSpec = { tests: Array<{ results: PwResult[] }> };
type PwSuite = { specs?: PwSpec[]; suites?: PwSuite[] };

function collectResults(s: PwSuite, out: PwResult[] = []): PwResult[] {
  for (const sp of s.specs ?? []) for (const t of sp.tests) out.push(...t.results);
  for (const sub of s.suites ?? []) collectResults(sub, out);
  return out;
}

// eslint-disable-next-line no-control-regex
const stripAnsi = (s: string) => s.replace(/\u001b\[[0-9;]*m/g, '');

function reasonOf(r: PwResult): string {
  const msg = stripAnsi(r.error?.message ?? (r.status === 'timedOut' ? 'test timed out' : r.status));
  const bp = /BUGPRINT: ([^\n]+)/.exec(msg);
  if (bp) return bp[1]!.replace(/\s+Expected:.*$/, '');
  return msg.split('\n')[0]!;
}

function usage(): never {
  console.log('Usage: bugprint repro <capsule.json> --base-url <url> [--mode reproduce|regression] [--runs 5] [--headed] [--workers 1]');
  process.exit(2);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.cmd !== 'repro' || !args.target) usage();
  if (!args.target.endsWith('.json') || !existsSync(args.target)) {
    console.error(
      `"${args.target}" is not a capsule file. Download the capsule JSON from the console (Repro tab) and pass its path.` +
        ' Fetching by incident id needs a signed-in CLI, which this version does not have.',
    );
    process.exit(2);
  }
  const v = validateCapsule(JSON.parse(readFileSync(args.target, 'utf8')));
  if (!v.ok) {
    console.error(`Invalid capsule: ${v.errors.slice(0, 5).join('; ')}`);
    process.exit(2);
  }
  const capsule = v.capsule;
  const dir = resolve(args.out ?? join(PKG, '.runs', capsule.id));
  mkdirSync(dir, { recursive: true });
  const specPath = join(dir, specFileName(capsule));
  writeFileSync(specPath, generateSpec(capsule, { mode: args.mode }));
  const reportPath = join(dir, 'results.json');
  writeFileSync(
    join(dir, 'playwright.config.ts'),
    `import { defineConfig, devices } from '@playwright/test';
export default defineConfig({ testDir: '.', timeout: 120_000, use: { ...devices['Desktop Chrome']${args.storageState ? `, storageState: ${JSON.stringify(args.storageState)}` : ''} } });
`,
  );

  console.log(`bugprint repro ${capsule.id} (${args.mode}) against ${args.baseUrl}, ${args.runs} run${args.runs === 1 ? '' : 's'}`);
  console.log(`  signature: ${describeSignature(capsule.failureSignature)}`);
  console.log(`  spec:      ${specPath}`);
  const bin = join(PKG, 'node_modules', '.bin', process.platform === 'win32' ? 'playwright.cmd' : 'playwright');
  const pwArgs = ['test', '-c', join(dir, 'playwright.config.ts'), '--repeat-each', String(args.runs), '--workers', String(args.workers), '--reporter=json'];
  if (args.headed) pwArgs.push('--headed');
  const res = spawnSync(bin, pwArgs, {
    cwd: dir,
    env: { ...process.env, BUGPRINT_BASE_URL: args.baseUrl, PLAYWRIGHT_JSON_OUTPUT_NAME: reportPath },
    encoding: 'utf8',
    shell: process.platform === 'win32',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (!existsSync(reportPath)) {
    console.error('Playwright did not produce a report.\n' + (res.stderr || res.stdout || '').slice(0, 2000));
    process.exit(2);
  }
  const report = JSON.parse(readFileSync(reportPath, 'utf8')) as { suites: PwSuite[] };
  const results = report.suites.flatMap((s) => collectResults(s));
  const passed = results.filter((r) => r.status === 'passed').length;
  const n = results.length;
  const reasons = [...new Set(results.filter((r) => r.status !== 'passed').map(reasonOf))];

  const summary = { capsuleId: capsule.id, mode: args.mode, passed, total: n, reasons };
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2));

  if (args.mode === 'reproduce') {
    if (passed > 0) {
      console.log(`\nREPRODUCED ${passed}/${n}${passed < n ? ` (flaky: ${n - passed} run${n - passed === 1 ? '' : 's'} did not reproduce: ${reasons.join('; ')})` : ''}`);
      process.exit(0);
    }
    console.log(`\nNOT REPRODUCED 0/${n}: ${reasons.join('; ') || 'no results'}`);
    process.exit(1);
  } else {
    if (passed === n && n > 0) {
      console.log(`\nREGRESSION TEST PASSED ${passed}/${n}: the failure did not happen`);
      process.exit(0);
    }
    console.log(`\nREGRESSION TEST FAILED ${n - passed}/${n}: ${reasons.join('; ')}`);
    process.exit(1);
  }
}

main();
