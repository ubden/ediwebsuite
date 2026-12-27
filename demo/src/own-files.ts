/** Puts the files the server reads from its own folder in place. Has to run before the modules of the server. */
import { putFile } from './node/files.ts';

/** The plugin in vite.config.ts gives every module of the program an address below this one. */
export const root = '/webedi/';
const texts = import.meta.glob(['../../LICENSE', '../../NOTICE', '../../THIRD-PARTY.md', '../../docs/terms.md', '../../docs/tr/kullanim-kosullari.md', '../../docs/de/nutzungsbedingungen.md', '../../packages/server/package.json', '../../packages/server/migrations/*.sql'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
for (const [name, text] of Object.entries(texts)) putFile(name.replace('../../', root), text);
