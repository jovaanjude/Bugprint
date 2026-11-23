import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/** Dev server only: lets the eval pages (nano.html, cloud.html) save results into eval/<name>/results.json. */
function evalResults(): Plugin {
  return {
    name: 'bugprint-eval-results',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__eval-results', (req, res) => {
        const name = (req.url ?? '').replace(/^\//, '');
        if (req.method !== 'POST' || !['nano', 'cloud'].includes(name)) { res.statusCode = 400; res.end(); return; }
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          try {
            JSON.parse(body);
            mkdirSync(resolve(import.meta.dirname, `../../eval/${name}`), { recursive: true });
            writeFileSync(resolve(import.meta.dirname, `../../eval/${name}/results.json`), body);
            res.statusCode = 200;
          } catch { res.statusCode = 400; }
          res.end();
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), evalResults()],
  envDir: '../../',
  server: { port: 5174, strictPort: true },
});
