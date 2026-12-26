import { createServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hasOpenssl, Sandbox } from '../../protocols/test/cms/support.ts';
import { completeChains, trustCompleteChains } from '../src/trust.ts';

/** Root > Second > Third > server, and Root > Direct. A store that has Root and Third, but not Second, is what Windows ends up with. */
describe.skipIf(!hasOpenssl)('trusted authorities', () => {
  let box: Sandbox;
  const before = getCACertificates('default');
  const pem = (name: string): string => box.read(`${name}.pem`).toString();
  const issue = (name: string, issuer: string, ext: string): void => {
    box.write(`${name}.ext`, ext);
    box.openssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.csr`, '-subj', `/CN=${name}`);
    box.openssl('x509', '-req', '-in', `${name}.csr`, '-CA', `${issuer}.pem`, '-CAkey', `${issuer}.key`, '-CAcreateserial', '-out', `${name}.pem`, '-days', '30', '-extfile', `${name}.ext`);
  };
  const authority = 'basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign,cRLSign\n';
  beforeAll(() => {
    box = new Sandbox();
    box.openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'Root.key', '-out', 'Root.pem', '-subj', '/CN=Root', '-days', '30');
    issue('Second', 'Root', authority); issue('Third', 'Second', authority); issue('Direct', 'Root', authority);
    issue('server', 'Third', 'subjectAltName=IP:127.0.0.1\n');
  });
  afterAll(() => { setDefaultCACertificates(before); box?.remove(); });

  it('leaves out an intermediate only when its issuer is missing', () => {
    expect(completeChains([pem('Third'), pem('Direct'), pem('Root'), pem('Root'), 'damaged'])).toEqual([pem('Direct'), pem('Root')]);
    expect(completeChains([pem('Third'), pem('Second'), pem('Root')])).toEqual([pem('Third'), pem('Second'), pem('Root')]);
    expect(completeChains([pem('Second'), pem('Third')])).toEqual([]);
  });

  it('accepts a server that is in order although the store has a stray intermediate', async () => {
    const server = createServer({ key: box.read('server.key'), cert: pem('server') + pem('Third') + pem('Second') }, (_, res) => { res.end('hello'); });
    await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
    const get = (): Promise<string> => fetch(`https://127.0.0.1:${(server.address() as AddressInfo).port}/`).then((r) => r.text(), (e: { cause?: { code?: string } }) => e.cause?.code ?? String(e));
    try {
      // First, because a connection that was accepted once is used again.
      setDefaultCACertificates([pem('Direct')]);
      trustCompleteChains();
      expect(await get()).not.toBe('hello');
      setDefaultCACertificates([pem('Root'), pem('Third')]);
      expect(await get()).toBe('UNABLE_TO_GET_ISSUER_CERT');
      trustCompleteChains();
      expect(await get()).toBe('hello');
    } finally { server.closeAllConnections(); server.close(); }
  });
});
