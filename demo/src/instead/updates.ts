/** Instead of packages/server/src/updates.ts: the page is always the newest one. */
import { repository, version } from '../../../packages/server/src/version.ts';
import { notHere } from './not-here.ts';

export const updateState = (): object => ({ version, repository, automatic: false, newer: false, by: 'hand' });
export const newerVersion = (): undefined => undefined;
export const lookForUpdate = (): never => { throw notHere(); };
export const startUpdate = lookForUpdate;
