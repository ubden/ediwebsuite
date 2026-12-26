import type { ConnectionKind } from '../forms/index.ts';
import { as2 } from './as2.ts';
import type { Driver } from './driver.ts';
import { email } from './email.ts';
import { folder } from './folder.ts';
import { ftp } from './ftp.ts';
import { oftp2 } from './oftp2.ts';
import { sftp } from './sftp.ts';
import { webhook } from './webhook.ts';

export const drivers: Record<ConnectionKind, Driver> = { folder, sftp, ftp, email, webhook, as2, oftp2 };
