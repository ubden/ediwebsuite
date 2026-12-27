import { copyFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';

const here = dirname(fileURLToPath(import.meta.url)).replaceAll('\\', '/'); const root = dirname(here); const server = `${root}/packages/server/src/`;
/** Modules of the program that cannot work in a browser, and what stands in for them. */
const instead: Record<string, string> = { 'secrets.ts': 'secrets', 'certificates.ts': 'certificates', 'backup.ts': 'backup', 'updates.ts': 'updates', 'transport/index.ts': 'drivers' };
const node = ['crypto', 'events', 'net', 'os', 'path', 'sqlite', 'url'];

export function inBrowser(): Plugin {
  return {
    name: 'webedi-in-browser', enforce: 'pre',
    resolveId(source, importer) {
      if (source === '@webedi/protocols') return `${here}/src/instead/protocols.ts`;
      if (source === 'node:fs') return `${here}/src/node/files.ts`;
      if (source.startsWith('node:') && node.includes(source.slice(5))) return `${here}/src/node/${source.slice(5)}.ts`;
      const from = importer?.replaceAll('\\', '/');
      if (!source.startsWith('.') || !from?.startsWith(server)) return undefined;
      const target = resolve(dirname(from), source).replaceAll('\\', '/'); const other = target.startsWith(server) ? instead[target.slice(server.length)] : undefined;
      return other && `${here}/src/instead/${other}.ts`;
    },
    transform(code, id) {
      const file = id.replaceAll('\\', '/');
      if (file.endsWith('/packages/web/src/styles.css')) return `${code}\n@source './';\n`;
      if (!/\/packages\/(core|label|server)\/src\/[^?]+\.ts$/.test(file)) return undefined;
      // The place of the module in the files of the tab (src/node/files.ts), and the Buffer that Node offers without asking.
      const place = `file:///webedi/${file.slice(root.length + 1)}`;
      return `${/\bBuffer\b/.test(code) ? `import { Buffer } from '${here}/src/node/buffer.ts'; ` : ''}${code.replaceAll('import.meta.url', JSON.stringify(place))}`;
    },
  };
}
/** GitHub Pages answers unknown addresses with this page, so that /messages/3 opens the program too. */
const everyAddress: Plugin = { name: 'webedi-every-address', apply: 'build', closeBundle() { copyFileSync(`${here}/dist/index.html`, `${here}/dist/404.html`); } };

export default defineConfig({
  root: here, base: '/ediwebsuite/', publicDir: '../packages/web/public',
  plugins: [inBrowser(), react(), tailwindcss(), everyAddress],
  build: { target: 'es2023', chunkSizeWarningLimit: 4000, license: { fileName: 'licenses.md' } },
  server: { fs: { allow: [root] } },
});
