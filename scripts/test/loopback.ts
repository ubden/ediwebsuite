/**
 * Runs before every test file. The program opens its ports for the office network, AS2 and OFTP2 on all addresses, which is right in use.
 * A test must never do that: the computer it runs on may have a public address. So every port is moved to 127.0.0.1, and checked.
 */
import { Server } from 'node:net';
import type { AddressInfo } from 'node:net';

const own = (host: unknown): boolean => typeof host === 'string' && (host === 'localhost' || host === '::1' || host.startsWith('127.'));
const listen = Server.prototype.listen as (this: Server, ...a: unknown[]) => Server;
Server.prototype.listen = function (this: Server, ...a: unknown[]): Server {
  const first = a[0];
  if (typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))) { if (typeof a[1] !== 'string') a.splice(1, 0, '127.0.0.1'); else if (!own(a[1])) a[1] = '127.0.0.1'; }
  else if (first && typeof first === 'object' && 'port' in first && !own((first as { host?: unknown }).host)) a[0] = { ...first, host: '127.0.0.1' };
  else if (first === undefined || typeof first === 'function') a.unshift(0, '127.0.0.1');
  this.prependOnceListener('listening', () => {
    const at = this.address() as AddressInfo | string | null;
    if (at && typeof at === 'object' && !own(at.address)) { this.close(); throw new Error(`A test opened port ${at.port} on ${at.address}, outside of this computer`); }
  });
  return listen.apply(this, a);
} as typeof Server.prototype.listen;
