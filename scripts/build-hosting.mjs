// Builds the console (served at /) and the demo shop (served at /shop/, API in a Service Worker)
// into dist/hosting for Firebase Hosting.
import { execSync } from 'node:child_process';
import { cpSync, rmSync, mkdirSync } from 'node:fs';

const run = (cmd, env) => execSync(cmd, { stdio: 'inherit', env: { ...process.env, ...env } });
run('pnpm --filter console build', { VITE_SHOP_URL: '/shop/' });
run('pnpm --filter demo-shop build', { SHOP_BASE: '/shop/', VITE_API_MODE: 'sw', VITE_CONSOLE_URL: '/' });
rmSync('dist/hosting', { recursive: true, force: true });
mkdirSync('dist/hosting', { recursive: true });
cpSync('apps/console/dist', 'dist/hosting', { recursive: true });
cpSync('apps/demo-shop/dist', 'dist/hosting/shop', { recursive: true });
console.log('dist/hosting ready: console at /, demo shop at /shop/');
