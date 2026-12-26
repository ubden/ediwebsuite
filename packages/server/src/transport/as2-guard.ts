/** An asynchronous MDN goes to an address the sender has chosen. It must not lead into our own network. */
import { lookup } from 'node:dns';
import type { LookupAddress } from 'node:dns';
import { BlockList, isIP } from 'node:net';
import type { LookupFunction } from 'node:net';
import { As2Error } from '@webedi/protocols';

const internal = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) internal.addSubnet(net, bits, 'ipv4');
// Among them the ranges that carry an IPv4 address inside: NAT64 and 6to4.
for (const [net, bits] of [['::', 127], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8]] as const) internal.addSubnet(net, bits, 'ipv6');

export const isInternal = (ip: string): boolean => { const v = isIP(ip); return v === 0 || internal.check(ip, v === 6 ? 'ipv6' : 'ipv4'); };
const hostOf = (url: URL): string => url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
export const sameHost = (url: URL, other: string | undefined): boolean => other !== undefined && URL.canParse(other) && hostOf(new URL(other)) === hostOf(url);
const refused = (host: string): As2Error => new As2Error('async-url-refused', `${host} is an address inside of our own network`);

/** The address is checked while the connection is made, so that a name cannot lead somewhere else after the check. */
const publicLookup: LookupFunction = (host, options, done) => {
  lookup(host, { ...options, all: true }, (e, list: LookupAddress[]) => {
    if (e) return done(e, '');
    if (list.length === 0 || list.some((a) => isInternal(a.address))) return done(refused(host), '');
    if (options.all) return done(null, list);
    done(null, list[0]!.address, list[0]!.family);
  });
};
/** Options for a request to `url`. The host of the partner itself is always allowed, also inside of a VPN. */
export function guarded(url: URL, partnerUrl: string | undefined): { lookup?: LookupFunction } {
  if (sameHost(url, partnerUrl)) return {};
  if (isIP(hostOf(url)) !== 0 && isInternal(hostOf(url))) throw refused(url.host);
  return { lookup: publicLookup };
}
