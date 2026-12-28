import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { pwa } from './pwa.ts';

export default defineConfig({
  plugins: [react(), tailwindcss(), pwa()],
  build: { target: 'es2023', chunkSizeWarningLimit: 1200, license: { fileName: 'licenses.md' } },
  server: { port: 5173, strictPort: true, proxy: { '/api': { target: `http://127.0.0.1:${process.env.WEBEDI_PORT ?? 4170}`, changeOrigin: false } } },
});
