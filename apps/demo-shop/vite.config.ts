import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Hosted build: served under /shop/ with the demo API in a Service Worker (VITE_API_MODE=sw).
export default defineConfig({
  base: process.env.SHOP_BASE ?? '/',
  plugins: [react(), tailwindcss()],
  envDir: '../../',
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': 'http://localhost:8787' },
  },
  build: {
    rollupOptions: {
      input: { main: 'index.html', sw: 'src/sw.ts' },
      output: { entryFileNames: (chunk) => (chunk.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js') },
    },
  },
});
