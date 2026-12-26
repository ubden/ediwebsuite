/**
 * Who counts as the office network. The port listens on every address of this computer, so the check of the caller
 * is what keeps the internet out, also when the computer has a public address or the router forwards the port.
 */
import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

const always: [string, number][] = [['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16]];

/** `192.168.1.0/24` or a single address. Undefined when it is neither, or when it would let everybody in. */
export function parseNetwork(text: string): { address: string; prefix: number; family: 'ipv4' | 'ipv6' } | undefined {
  const [address = '', bits, more] = text.trim().split('/'); const v = isIP(address); const max = v === 6 ? 128 : 32;
  if (v === 0 || more !== undefined || (bits !== undefined && !/^\d{1,3}$/.test(bits))) return undefined;
  const prefix = bits === undefined ? max : Number(bits);
  return prefix < 8 || prefix > max ? undefined : { address, prefix, family: v === 6 ? 'ipv6' : 'ipv4' };
}

export type Allowed = (ip: string | undefined) => boolean;
export function officeNetwork(extra: readonly string[] = []): Allowed {
  const list = new BlockList();
  for (const [net, bits] of always) list.addSubnet(net, bits, 'ipv4');
  list.addAddress('::1', 'ipv6'); list.addSubnet('fc00::', 7, 'ipv6'); list.addSubnet('fe80::', 10, 'ipv6');
  for (const x of extra) { const n = parseNetwork(x); if (n) list.addSubnet(n.address, n.prefix, n.family); }
  return (ip) => {
    const plain = (ip ?? '').replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, ''); const v = isIP(plain);
    return v !== 0 && list.check(plain, v === 6 ? 'ipv6' : 'ipv4');
  };
}

/** Addresses under which colleagues reach this computer. */
export const officeAddresses = (allowed: Allowed): string[] => Object.values(networkInterfaces()).flatMap((l) => l ?? []).filter((a) => a.family === 'IPv4' && !a.internal && allowed(a.address)).map((a) => a.address);
