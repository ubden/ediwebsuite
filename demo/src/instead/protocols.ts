/** Instead of the package @webedi/protocols: the drivers of the demo speak no protocol. */
import { createHash } from '../node/crypto.ts';

export const certificateId = (der: Uint8Array): string => createHash('sha256').update(der).digest('hex');
