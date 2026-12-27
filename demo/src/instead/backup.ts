/** Instead of packages/server/src/backup.ts. */
import { notHere } from './not-here.ts';

export const createBackup = (): never => { throw notHere(); };
export const prepareRestore = createBackup;
