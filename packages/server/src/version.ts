import { readFileSync } from 'node:fs';
/** Where new versions come from. */
export const repository = 'ubden/ediwebsuite';
export const version = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
