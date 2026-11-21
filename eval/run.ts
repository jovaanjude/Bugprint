/**
 * pnpm eval [--runs 10] [--repro-runs 1] [--skip-repro]
 *
 * Runs each planted scenario N times in a real browser and measures, exactly:
 *   - matched successful run found (local buffer)
 *   - first divergence equals the scenario's expected fact
 *   - generated repro: REPRODUCED rate (bugged build) and NOT REPRODUCED rate (fixed build)
 *   - redaction leaks: seeded corpus + typed values / reporter note in every capsule (must be 0)
 * Writes eval/results.json and prints a table. Gemini Nano step quality and AI latency are measured
 * on a machine with the on-device model (see README); this runner records them as not measured.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { analyze, redact, type Capsule } from '@bugprint/core';
import { SCENARIOS, TYPED } from './scenarios';

const ROOT = resolve(import.meta.dirname, '..');
const EVAL = import.meta.dirname;
const arg = (name: string, d: number) => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? Number(process.argv[i + 1]) : d;
};
const RUNS = arg('--runs', 10);
const REPRO_RUNS = arg('--repro-runs', 1);
const SKIP_REPRO = process.argv.includes('--skip-repro');
const OUT = join(EVAL, 'runs');
const shell = process.platform === 'win32';

async function up(url: string) {
  try {
    return (await fetch(url)).ok;
  } catch {
    return false;
  }
}

async function ensureServers(): Promise<() => void> {
  const procs: ReturnType<typeof spawn>[] = [];
  if (!(await up('http://localhost:8787/api/health'))) procs.push(spawn('pnpm', ['--filter', 'demo-api', 'start'], { cwd: ROOT, shell, stdio: 'ignore' }));
  if (!(await up('http://localhost:5173'))) procs.push(spawn('pnpm', ['--filter', 'demo-shop', 'dev'], { cwd: ROOT, shell, stdio: 'ignore' }));
  for (let i = 0; i < 60 && !((await up('http://localhost:8787/api/health')) && (await up('http://localhost:5173'))); i++) await new Promise((r) => setTimeout(r, 1000));
  return () => {
    for (const p of procs) {
      if (shell && p.pid) spawnSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' });
      else p.kill();
    }
  };
}

function repro(file: string, baseUrl: string): { reproduced: boolean; line: string } {
  const r = spawnSync('pnpm', ['--silent', 'bugprint', 'repro', file, '--base-url', baseUrl, '--runs', String(REPRO_RUNS)], { cwd: ROOT, shell, encoding: 'utf8' });
  const line = (r.stdout ?? '').trim().split('\n').pop() ?? '';
  return { reproduced: /^REPRODUCED/.test(line), line };
}

function corpusLeaks(): { fixtures: number; leaks: string[] } {
  const dir = join(EVAL, 'redaction-corpus');
  const leaks: string[] = [];
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  for (const f of files) {
    const fx = JSON.parse(readFileSync(join(dir, f), 'utf8')) as { input: unknown; secrets: string[] };
    const out = JSON.stringify(redact(fx.input, { salt: 'eval' }).value).toLowerCase();
    for (const s of fx.secrets) if (out.includes(s.toLowerCase())) leaks.push(`${f}: ${s}`);
  }
  return { fixtures: files.length, leaks };
}

async function main() {
  const started = Date.now();
  rmSync(OUT, { recursive: true, force: true });
  const stop = await ensureServers();
  try {
    console.log(`Collecting ${RUNS} run(s) of each planted scenario…`);
    spawnSync('npx', ['playwright', 'test', '--config', 'playwright.config.ts', 'collect', '--repeat-each', String(RUNS), '--reporter=dot'], {
      cwd: EVAL,
      shell,
      stdio: 'inherit',
      env: { ...process.env, EVAL_OUT: OUT },
    });

    const rows = [];
    const typedLeaks: string[] = [];
    for (const s of SCENARIOS) {
      const files = existsSync(OUT) ? readdirSync(OUT).filter((f) => f.startsWith(`s${s.n}-`)) : [];
      let matched = 0;
      let divergenceOk = 0;
      let reproduced = 0;
      let fixedNotReproduced = 0;
      let reproTried = 0;
      const misses: string[] = [];
      for (const f of files) {
        const path = join(OUT, f);
        const raw = readFileSync(path, 'utf8');
        const c = JSON.parse(raw) as Capsule;
        for (const v of [...Object.values(TYPED), 'asha.verma@gmail.com']) if (raw.includes(v)) typedLeaks.push(`${f}: ${v}`);
        if (c.baseline) matched++;
        const an = analyze(c.failing, c.baseline);
        const fact = an.facts.find((x) => x.id === an.firstDivergence?.factId);
        const text = `${fact?.text ?? ''} ${an.firstDivergence?.summary ?? ''}`;
        if (fact?.type === s.expectedDivergence.type && s.expectedDivergence.includes.every((i) => text.includes(i))) divergenceOk++;
        else misses.push(`${f}: got ${fact ? `${fact.type} ${fact.text}` : 'no divergence'}`);
        if (!SKIP_REPRO) {
          reproTried++;
          const bug = repro(path, 'http://localhost:5173/');
          if (bug.reproduced) reproduced++;
          else misses.push(`${f}: repro ${bug.line}`);
          const fixed = repro(path, 'http://localhost:5173/?fixed=1');
          if (!fixed.reproduced) fixedNotReproduced++;
        }
        process.stdout.write('.');
      }
      rows.push({
        scenario: s.n,
        title: `${s.title} (planted)`,
        runs: files.length,
        matchedBaseline: matched,
        firstDivergenceCorrect: divergenceOk,
        reproduced: SKIP_REPRO ? null : reproduced,
        fixedBuildNotReproduced: SKIP_REPRO ? null : fixedNotReproduced,
        reproTried: SKIP_REPRO ? 0 : reproTried,
        misses,
      });
    }
    const corpus = corpusLeaks();
    const results = {
      date: new Date().toISOString(),
      runsPerScenario: RUNS,
      reproRunsPerCapsule: REPRO_RUNS,
      durationMin: Math.round((Date.now() - started) / 6000) / 10,
      scenarios: rows,
      redaction: { corpusFixtures: corpus.fixtures, corpusLeaks: corpus.leaks, capsuleLeaks: typedLeaks },
      notMeasuredHere: ['Gemini Nano steps vs scripted actions (needs Chrome with the on-device model)', 'AI latency by source (needs a configured Firebase project)'],
    };
    writeFileSync(join(EVAL, 'results.json'), JSON.stringify(results, null, 2));

    console.log('\n\n| # | Scenario | Runs | Matched run | First divergence | REPRODUCED | Fixed build: not reproduced |');
    console.log('|---|---|---|---|---|---|---|');
    for (const r of rows)
      console.log(`| ${r.scenario} | ${r.title} | ${r.runs} | ${r.matchedBaseline}/${r.runs} | ${r.firstDivergenceCorrect}/${r.runs} | ${r.reproduced ?? '–'}/${r.reproTried || '–'} | ${r.fixedBuildNotReproduced ?? '–'}/${r.reproTried || '–'} |`);
    console.log(`\nRedaction: ${corpus.leaks.length} leaks in ${corpus.fixtures} corpus fixtures; ${typedLeaks.length} typed/note values found in ${rows.reduce((a, r) => a + r.runs, 0)} capsules.`);
    for (const r of rows) for (const m of r.misses) console.log(`  miss S${r.scenario}: ${m}`);
    console.log(`\nWrote eval/results.json (${results.durationMin} min).`);
    if (corpus.leaks.length || typedLeaks.length) process.exitCode = 1;
  } finally {
    stop();
  }
}

void main();
