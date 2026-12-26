/** Which authorities this program trusts: the list of Node and that of the operating system. */
import { X509Certificate } from 'node:crypto';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';

const parse = (pem: string): { pem: string; x: X509Certificate } | undefined => { try { return { pem, x: new X509Certificate(pem) }; } catch { return undefined; } };

/**
 * Leaves out intermediate certificates whose own issuer is not in the list. Windows collects intermediates in its store.
 * OpenSSL prefers them to those that the server sends, does not go back, and then refuses a server that is in order
 * with UNABLE_TO_GET_ISSUER_CERT. The others stay, because some servers forget to send theirs.
 */
export function completeChains(pems: readonly string[]): string[] {
  const all = [...new Set(pems)].map(parse).filter((c) => c !== undefined);
  const kept = new Set(all.filter(({ x }) => x.subject === x.issuer));
  for (let before = -1; before !== kept.size;) {
    before = kept.size;
    for (const c of all) if (!kept.has(c) && [...kept].some((k) => k.x.subject === c.x.issuer && c.x.checkIssued(k.x))) kept.add(c);
  }
  return all.filter((c) => kept.has(c)).map((c) => c.pem);
}

/** For every connection that this process opens from now on. */
export function trustCompleteChains(): void {
  setDefaultCACertificates(completeChains(getCACertificates('default')));
}
