/** TLS settings and the explanation of TLS errors. Verification is never switched off without a trace event. */
import { X509Certificate, type KeyObject } from 'node:crypto';
import { getCACertificates, type SecureContextOptions, type TLSSocket } from 'node:tls';
import type { OftpEndCode } from './types.ts';

export interface TlsIdentity {
  key: KeyObject;
  /** DER, own certificate first, then the intermediate certificates. */
  chain: Uint8Array[];
}

export interface OftpTlsClientOptions {
  /** Certificates of trusted CAs (DER). Given: they replace the default list. */
  ca?: Uint8Array[];
  /** Trust the default list as well, when `ca` is given: that of Node, and the system store with `--use-system-ca`. Default false. */
  builtInCa?: boolean;
  /**
   * The server must present exactly one of these certificates (DER). CA and host name are not looked at then, the
   * validity period is. The usual choice for self-signed certificates, with old and new one during a change.
   * Together with `ca`, any other certificate has to pass the usual check: chain, validity and host name.
   */
  pinned?: Uint8Array[];
  /** Client certificate for mutual TLS. */
  identity?: TlsIdentity;
  /** Name for SNI and for the check of the host name. Default: the host. */
  serverName?: string;
  /** false accepts a certificate that was issued for another host name. Traced as warning. Default true. */
  checkHostName?: boolean;
  /** true accepts any certificate. Only for tests, traced as warning in every session. Default false. */
  insecureAcceptAnyCertificate?: boolean;
  /** Default TLSv1.2. Older versions are not possible. */
  minVersion?: 'TLSv1.2' | 'TLSv1.3';
  /** OpenSSL cipher list, only when a partner needs it. */
  ciphers?: string;
}

export interface OftpTlsServerOptions {
  identity: TlsIdentity;
  /**
   * none: do not ask. optional: ask, and leave the decision to `OftpPartnerConfig.tlsCertificates`.
   * required: refuse the handshake without a certificate that `ca` trusts. Default none.
   */
  clientCertificate?: 'none' | 'optional' | 'required';
  /** Trusted CAs, or self-signed client certificates (DER). */
  ca?: Uint8Array[];
  minVersion?: 'TLSv1.2' | 'TLSv1.3';
  ciphers?: string;
}

const pem = (der: Uint8Array): string =>
  `-----BEGIN CERTIFICATE-----\n${Buffer.from(der).toString('base64').replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`;

/** A sentence when the certificate is outside of its validity period, otherwise null. */
export function validityProblem(der: Uint8Array): string | null {
  const x = new X509Certificate(der);
  const now = Date.now();
  return now > Date.parse(x.validTo) || now < Date.parse(x.validFrom) ? `The certificate is valid from ${x.validFrom} to ${x.validTo}` : null;
}

export function secureContext(o: { identity?: TlsIdentity; ca?: Uint8Array[]; builtInCa?: boolean; minVersion?: 'TLSv1.2' | 'TLSv1.3'; ciphers?: string }): SecureContextOptions {
  return {
    minVersion: o.minVersion ?? 'TLSv1.2',
    ...(o.ciphers && { ciphers: o.ciphers }),
    // Partial chains: an issuing CA that the user has listed is trusted, also when its root is not listed.
    ...(o.ca && { ca: [...o.ca.map(pem), ...(o.builtInCa ? getCACertificates('default') : [])], allowPartialTrustChain: true }),
    ...(o.identity && {
      key: o.identity.key.export({ type: 'pkcs8', format: 'pem' }),
      cert: o.identity.chain.map(pem).join(''),
    }),
  };
}

export const peerCertificateOf = (socket: TLSSocket): Uint8Array | null => {
  const cert = socket.getPeerX509Certificate();
  return cert ? new Uint8Array(cert.raw) : null;
};

export type TlsVerdict = { ok: true; code: string; warning: boolean; detail?: string } | { ok: false; code: OftpEndCode; detail: string };

/** Decides about the server certificate after the handshake, before a single octet is sent. */
export function judgeServer(socket: TLSSocket, o: OftpTlsClientOptions): TlsVerdict {
  const cert = peerCertificateOf(socket);
  if (o.insecureAcceptAnyCertificate) {
    return { ok: true, code: 'tls-not-verified', warning: true, detail: 'The certificate of the server is NOT verified, as configured' };
  }
  if (!cert) return { ok: false, code: 'tls-untrusted', detail: 'The server presented no certificate' };
  const exact = o.pinned?.some((p) => Buffer.compare(p, cert) === 0) === true;
  if (o.pinned && (exact || !o.ca)) {
    if (!exact) return { ok: false, code: 'tls-untrusted', detail: 'The server presented another certificate than the one stored for this partner' };
    const problem = validityProblem(cert);
    if (problem) return { ok: false, code: 'tls-expired', detail: problem };
    return { ok: true, code: 'tls-pinned', warning: false };
  }
  if (socket.authorized) return { ok: true, code: 'tls-verified', warning: false };
  const problem: unknown = socket.authorizationError;
  const error = errorCode(problem) || String(problem);
  if (o.checkHostName === false && error === 'ERR_TLS_CERT_ALTNAME_INVALID') {
    return { ok: true, code: 'tls-host-name-ignored', warning: true, detail: 'The certificate was issued for another host name, accepted as configured' };
  }
  return { ok: false, code: tlsEndCode(error), detail: `The certificate of the server is not trusted: ${error}` };
}

/** Maps an error code of Node or OpenSSL to a code that can be explained to a user. */
export function tlsEndCode(code: string): OftpEndCode {
  if (/CERT_HAS_EXPIRED|CERT_NOT_YET_VALID/.test(code)) return 'tls-expired';
  if (/ALTNAME_INVALID/.test(code)) return 'tls-host-name';
  // Alerts that a server sends about the certificate of the client, or because there is none.
  if (/ALERT_(BAD_CERTIFICATE|UNSUPPORTED_CERTIFICATE|CERTIFICATE_|UNKNOWN_CA)|PEER_DID_NOT_RETURN_A_CERTIFICATE/.test(code)) return 'tls-client-certificate';
  if (/SELF_SIGNED|UNABLE_TO|CERT_|INVALID_CA|INVALID_PURPOSE/.test(code)) return 'tls-untrusted';
  return 'tls-failed';
}

export const errorCode = (e: unknown): string => {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : '';
};
