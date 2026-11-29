// Builds the console (served at /) and the demo shop (served at /shop/, API in a Service Worker)
// into dist/hosting for Firebase Hosting.
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

// The apps pass import.meta.env to the Firebase setup, so Vite inlines EVERY VITE_ variable from .env.
// The App Check debug token is dev-only and must never ship: an empty value in the process environment
// overrides .env (Vite gives existing env vars priority), and the output is scanned for it below.
const NO_DEV_SECRETS = { VITE_APPCHECK_DEBUG_TOKEN: '' };
const run = (cmd, env) => execSync(cmd, { stdio: 'inherit', env: { ...process.env, ...NO_DEV_SECRETS, ...env } });
run('pnpm --filter console build', { VITE_SHOP_URL: '/shop/' });
run('pnpm --filter demo-shop build', { SHOP_BASE: '/shop/', VITE_API_MODE: 'sw', VITE_CONSOLE_URL: '/' });
rmSync('dist/hosting', { recursive: true, force: true });
mkdirSync('dist/hosting', { recursive: true });
cpSync('apps/console/dist', 'dist/hosting', { recursive: true });
cpSync('apps/demo-shop/dist', 'dist/hosting/shop', { recursive: true });

// Refuse to produce a deployable build that contains a dev-only secret from .env.
const env = existsSync('.env') ? readFileSync('.env', 'utf8') : '';
const secrets = ['VITE_APPCHECK_DEBUG_TOKEN', 'ELEVENLABS_API_KEY']
  .map((k) => new RegExp(`^${k}=(.+)$`, 'm').exec(env)?.[1]?.trim())
  .filter((v) => v && v.length >= 8);
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : [join(dir, d.name)]));
for (const f of files('dist/hosting')) {
  const text = readFileSync(f, 'utf8');
  if (secrets.some((s) => text.includes(s))) {
    rmSync('dist/hosting', { recursive: true, force: true });
    throw new Error(`A dev-only secret from .env was found in ${f}; dist/hosting deleted. Do not deploy.`);
  }
}
console.log('dist/hosting ready: console at /, demo shop at /shop/ (checked: no dev-only secrets)');
