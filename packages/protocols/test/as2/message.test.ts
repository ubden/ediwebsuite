import { createPrivateKey, X509Certificate } from 'node:crypto';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import {
  As2Error, buildAs2Message, buildMdn, calculateMic, checkAsyncUrl, formatAs2Name, formatMic, kindOfAs2, parseAs2Message, parseAs2Name, parseDisposition,
  parseMdn, parseMic, readAs2Envelope, type As2MessageInput, type As2ParseOptions, type As2Received, type HeadersInput,
} from '../../src/as2/index.ts';
import { decodeText, encodeText, parseEntity, parseValue, safeFilename, splitMultipart } from '../../src/as2/mime.ts';
import { generateIdentity } from '../../src/cert/index.ts';
import { compress, encrypt, sign, type Identity } from '../../src/cms/index.ts';
import { hasOpenssl, Sandbox } from '../cms/support.ts';

const payload = Buffer.from("UNB+UNOC:3+A+B+261226:1200+1'\r\nUNZ+0+1'\r\n");
let alice: Identity;
let bob: Identity;
let mallory: Identity;
let receiver: As2ParseOptions;
beforeAll(async () => {
  [alice, bob, mallory] = await Promise.all(['Alice', 'Bob', 'Mallory'].map((cn) => generateIdentity({ subject: { cn }, keyBits: 2048 }))) as [Identity, Identity, Identity];
  receiver = { identities: [bob], trusted: [alice.cert] };
});

const build = (more: Partial<As2MessageInput> = {}) => buildAs2Message({ from: 'alice', to: 'bob', payload, ...more });
const signedAndEncrypted = (): Partial<As2MessageInput> =>
  ({ sign: { identity: alice, digest: 'sha256' }, encrypt: { recipients: [bob.cert], cipher: 'aes256-cbc' }, mdn: { signed: true } });
const codeOf = (fn: () => unknown): string => {
  try { fn(); } catch (e) { return e instanceof As2Error ? e.code : `not an As2Error: ${e}`; }
  return 'no error';
};

describe('messages that must be refused', () => {
  const refuse = (headers: HeadersInput, body: Uint8Array, options: As2ParseOptions, code: string, text: string): As2Received => {
    const received = parseAs2Message(headers, body, options);
    expect(received.error).toMatchObject({ code, disposition: { text } });
    expect(received.payload).toBeUndefined();
    expect(received.attachments).toEqual([]);
    // The way back: a signed MDN with the right modifier.
    const mdn = buildMdn({ request: received, identity: bob, signed: true });
    const answer = parseMdn(mdn.headers, mdn.body, { trusted: [bob.cert], requireSigned: true, expected: { messageId: received.messageId } });
    expect(answer).toMatchObject({ ok: false, signed: true, error: { code: 'mdn-negative' }, disposition: received.error!.disposition });
    return received;
  };

  it('content changed on the way', () => {
    const m = build({ sign: { identity: alice, digest: 'sha256' } });
    m.body[m.body.indexOf('UNOC')]! ^= 1;
    refuse(m.headers, m.body, receiver, 'digest-mismatch', 'integrity-check-failed');
  });

  it('header inside the signature changed', () => {
    const m = build({ sign: { identity: alice, digest: 'sha256' }, filename: 'a.edi' });
    m.body[m.body.indexOf('a.edi')] = 0x62;
    refuse(m.headers, m.body, receiver, 'digest-mismatch', 'integrity-check-failed');
  });

  it('wrong signer', () => {
    const m = build({ sign: { identity: mallory, digest: 'sha256' } });
    const received = refuse(m.headers, m.body, receiver, 'signer-untrusted', 'authentication-failed');
    expect(Buffer.compare(received.signer!, mallory.cert)).toBe(0);
  });

  it('wrong recipient', () => {
    const m = build({ encrypt: { recipients: [mallory.cert], cipher: 'aes256-cbc' } });
    const received = refuse(m.headers, m.body, receiver, 'decryption-failed', 'decryption-failed');
    const serial = new X509Certificate(mallory.cert).serialNumber.toUpperCase();
    expect(received.error!.detail).toContain(serial);
    // The other side learns no more than the modifier.
    const mdn = buildMdn({ request: received, identity: bob, signed: true });
    expect(mdn.body.toString('latin1')).not.toContain(serial);
  });

  it('damaged encryption and damaged compression', () => {
    const e = build({ encrypt: { recipients: [bob.cert], cipher: 'aes256-cbc' } });
    refuse(e.headers, e.body.subarray(0, e.body.length - 5), receiver, 'decryption-failed', 'decryption-failed');
    const c = build({ compress: 'before-signing' });
    c.body[c.body.length - 8]! ^= 0xff;
    refuse(c.headers, c.body, receiver, 'decompression-failed', 'decompression-failed');
  });

  it('decompression bomb', () => {
    const m = build({ payload: Buffer.alloc(5_000_000), compress: 'before-signing' });
    refuse(m.headers, m.body, { ...receiver, maxBytes: 1_000_000 }, 'size-limit', 'decompression-failed');
  });

  it('less security than agreed', () => {
    const plain = build();
    refuse(plain.headers, plain.body, { ...receiver, requireSigned: true }, 'signature-required', 'insufficient-message-security');
    refuse(plain.headers, plain.body, { ...receiver, requireEncrypted: true }, 'encryption-required', 'insufficient-message-security');
    const encryptedOnly = build({ encrypt: { recipients: [bob.cert], cipher: 'aes256-cbc' } });
    refuse(encryptedOnly.headers, encryptedOnly.body, { ...receiver, requireSigned: true }, 'signature-required', 'insufficient-message-security');
  });

  it('cut off, or without a boundary', () => {
    const m = build({ sign: { identity: alice, digest: 'sha256' } });
    refuse(m.headers, m.body.subarray(0, m.body.length - 40), receiver, 'message-malformed', 'unexpected-processing-error');
    refuse({ ...m.headers, 'Content-Type': 'multipart/signed' }, m.body, receiver, 'message-malformed', 'unexpected-processing-error');
    refuse({ ...m.headers, 'Content-Type': 'application/pkcs7-mime' }, Buffer.from('hello'), receiver, 'message-malformed', 'unexpected-processing-error');
  });

  it('endless nesting', () => {
    let body: Uint8Array = payload;
    for (let i = 0; i < 10; i++) body = Buffer.concat([Buffer.from('Content-Type: application/pkcs7-mime\r\n\r\n'), compress(body)]);
    refuse({ ...build().headers, 'Content-Type': 'application/pkcs7-mime' }, compress(body), receiver, 'message-malformed', 'unexpected-processing-error');
  });

  it('missing headers', () => {
    const { 'Message-ID': _, ...headers } = build().headers;
    expect(parseAs2Message(headers, payload, receiver).error).toMatchObject({ code: 'header-missing' });
    expect(parseAs2Message({}, new Uint8Array(0), receiver).error).toMatchObject({ code: 'header-missing' });
    expect(parseAs2Message({ ...build().headers, 'AS2-From': 'Döküm' }, payload, receiver).error).toMatchObject({ code: 'header-missing', detail: 'Missing or invalid header: AS2-From' });
  });

  it('demands that nobody can meet', () => {
    const m = build();
    const options = (value: string) => ({ ...m.headers, 'Disposition-Notification-To': 'x', 'Disposition-Notification-Options': value });
    expect(parseAs2Message(options('signed-receipt-protocol=required, pgp-signature'), m.body).error)
      .toMatchObject({ code: 'mdn-protocol-unsupported', disposition: { status: 'failed', modifier: 'failure', text: 'unsupported format' } });
    expect(parseAs2Message(options('signed-receipt-protocol=optional, pkcs7-signature; signed-receipt-micalg=required, md5'), m.body).error)
      .toMatchObject({ code: 'mdn-digest-unsupported', disposition: { text: 'unsupported MIC-algorithms' } });
  });
});

describe('what other software sends', () => {
  const headers = (type: string, more: HeadersInput = {}): HeadersInput => ({ 'as2-from': 'alice', 'as2-to': 'bob', 'message-id': '<1@x>', 'content-type': type, ...more });
  const inner = 'Content-Type: application/EDI-X12;\r\n name="invoice 1.x12"\r\nContent-Transfer-Encoding: 7bit\r\n\r\nISA*00*~\r\nIEA*1~';
  const multipart = (content: string, signature: Uint8Array, eol = '\r\n', encoding = 'base64'): Buffer => Buffer.concat([
    Buffer.from(`This is a preamble.${eol}--b1${eol}${content}${eol}--b1${eol}content-type: application/x-pkcs7-signature${eol}Content-Transfer-Encoding: ${encoding}${eol}${eol}`, 'latin1'),
    encoding === 'base64' ? Buffer.from(Buffer.from(signature).toString('base64')) : signature, Buffer.from(`${eol}--b1--${eol}epilogue`),
  ]);
  const signature = (text: string): Uint8Array => sign(Buffer.from(text), alice, { digest: 'sha256', encapsulate: false });

  it('folded headers, unquoted boundary, preamble, x-pkcs7 names, any case', () => {
    const received = parseAs2Message(
      headers('Multipart/Signed; micalg="SHA256"; Boundary=b1;\r\n Protocol="application/x-pkcs7-signature"'), multipart(inner, signature(inner)), receiver);
    expect(received.error).toBeUndefined();
    expect(received).toMatchObject({ signed: true, digest: 'sha256', filename: 'invoice 1.x12', contentType: 'application/edi-x12', mic: calculateMic(Buffer.from(inner), 'sha256') });
    expect(received.payload!.toString()).toBe('ISA*00*~\r\nIEA*1~');
  });

  it('binary signature', () => {
    expect(parseAs2Message(headers('multipart/signed; boundary=b1'), multipart(inner, signature(inner), '\r\n', 'binary'), receiver).error).toBeUndefined();
  });

  it('text signed with CR LF, but sent with LF', () => {
    const sent = multipart(inner.replaceAll('\r\n', '\n'), signature(inner), '\n');
    const received = parseAs2Message(headers('multipart/signed; boundary=b1'), sent, receiver);
    expect(received.error).toBeUndefined();
    expect(received.mic).toEqual(calculateMic(Buffer.from(inner), 'sha256'));
    const old = parseAs2Message(headers('multipart/signed; boundary=b1'), sent, { ...receiver, compat: { canonicalizeMic: false } });
    expect(old.mic).toEqual(calculateMic(Buffer.from(inner.replaceAll('\r\n', '\n')), 'sha256'));
  });

  it('opaque signature inside encryption, with base64 and without saying so', () => {
    const opaque = sign(Buffer.from(inner), alice, { digest: 'sha256', encapsulate: true });
    const layer = Buffer.concat([Buffer.from('Content-Type: application/x-pkcs7-mime; smime-type=signed-data\r\n\r\n'), Buffer.from(Buffer.from(opaque).toString('base64'))]);
    const received = parseAs2Message(headers('application/x-pkcs7-mime'), encrypt(layer, [bob.cert], 'aes128-cbc'), receiver);
    expect(received.error).toBeUndefined();
    expect(received).toMatchObject({ signed: true, encrypted: true, cipher: 'aes128-cbc', mic: calculateMic(Buffer.from(inner), 'sha256') });
  });

  it('encrypted content without any MIME headers', () => {
    const received = parseAs2Message(headers('application/pkcs7-mime; smime-type=enveloped-data'), encrypt(payload, [bob.cert], 'aes256-cbc'), receiver);
    expect(received.error).toBeUndefined();
    expect(received.contentType).toBe('application/octet-stream');
    expect(Buffer.compare(received.payload!, payload)).toBe(0);
  });

  it('the file name in the headers of the whole message, but not the one of the CMS object', () => {
    const body = encrypt(payload, [bob.cert], 'aes256-cbc'); const nameIn = (disposition: string, content = body) => parseAs2Message(headers('application/pkcs7-mime', { 'content-disposition': `attachment; filename="${disposition}"` }), content, receiver).filename;
    expect(nameIn('call-off.edi')).toBe('call-off.edi'); expect(nameIn('../../x.edi')).toBe('x.edi'); for (const name of ['smime.p7m', 'SMIME.P7Z', 'message.p7m', 'smime']) expect(nameIn(name)).toBeUndefined();
    expect(nameIn('outside.edi', encrypt(Buffer.from('Content-Type: text/plain; name="inside.edi"\r\n\r\nabc'), [bob.cert], 'aes256-cbc'))).toBe('inside.edi');
  });

  it('text content under encryption: line ends are fixed for the MIC only', () => {
    const text = 'Content-Type: text/plain\nContent-Transfer-Encoding: 8bit\n\na\nb';
    const body = encrypt(Buffer.from(text), [bob.cert], 'aes256-cbc');
    const received = parseAs2Message(headers('application/pkcs7-mime'), body, receiver);
    expect(received.payload!.toString()).toBe('a\nb');
    expect(received.mic).toEqual(calculateMic(Buffer.from(text.replaceAll('\n', '\r\n')), 'sha1'));
    expect(parseAs2Message(headers('application/pkcs7-mime'), body, { ...receiver, compat: { canonicalizeMic: false } }).mic).toEqual(calculateMic(Buffer.from(text), 'sha1'));
  });

  it('several documents in one message', () => {
    const body = Buffer.from('--x\r\nContent-Type: application/EDIFACT\r\n\r\nUNB\r\n--x\r\nContent-Type: application/pdf; name="..\\\\..\\\\label.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\nJVBERg==\r\n--x--');
    const received = parseAs2Message(headers('multipart/related; boundary=x'), body);
    expect(received.payload!.toString()).toBe('UNB');
    expect(received.attachments).toEqual([{ filename: 'label.pdf', contentType: 'application/pdf', content: Buffer.from('%PDF') }]);
  });

  it('transfer encodings of the payload', () => {
    const plain = (encoding: string, body: string) => parseAs2Message(headers('application/xml', { 'content-transfer-encoding': encoding }), Buffer.from(body)).payload!.toString();
    expect(plain('base64', 'PGEv\r\nPg==')).toBe('<a/>');
    expect(plain('quoted-printable', '<a x=3D"=C3=BC"=\r\n/>')).toBe('<a x="ü"/>');
    expect(plain('binary', 'a=3D')).toBe('a=3D');
  });

  it.each(['sha1', 'sha-1', 'SHA-1'])('digest spelled %s', (name) => {
    const received = parseAs2Message(headers('application/edifact', {
      'disposition-notification-to': 'x', 'disposition-notification-options': `signed-receipt-protocol=optional, pkcs7-signature; signed-receipt-micalg=optional, md5, ${name}, sha256`,
    }), payload);
    expect(received.mdnRequest).toEqual({ requested: true, signed: true, digests: ['sha1', 'sha256'], digestNames: { sha1: name, sha256: 'sha256' } });
    expect(received.mic).toEqual(calculateMic(payload, 'sha1'));
    // mendelson AS2 compares the whole field, with the name of the digest as it has asked for it.
    expect(buildMdn({ request: received, identity: bob }).body.toString('latin1')).toContain(`Received-Content-MIC: ${received.mic!.value}, ${name}\r\n`);
  });

  it('only compressed, with the content type of the file outside (mendelson AS2)', () => {
    const file = Buffer.from('Content-Type: application/EDI-Consent\r\nContent-Transfer-Encoding: binary\r\n\r\nUNB\nUNZ\n');
    const body = Buffer.concat([Buffer.from('Content-Type: application/pkcs7-mime; name="smime.p7z"; smime-type=compressed-data\r\nContent-Transfer-Encoding: binary\r\nContent-Description: S/MIME Compressed Message\r\n\r\n'), compress(file)]);
    const received = parseAs2Message(headers('application/EDI-Consent', { 'content-disposition': 'attachment; filename="a.edi"' }), body, receiver);
    expect(received.error).toBeUndefined(); expect(received).toMatchObject({ compressed: true, signed: false, filename: 'a.edi', mic: calculateMic(file, 'sha1') }); expect(received.payload!.toString()).toBe('UNB\nUNZ\n');
    // A partner who has to sign cannot get around it this way, and a file that only looks similar stays as it is.
    expect(parseAs2Message(headers('application/EDI-Consent'), body, { ...receiver, requireSigned: true }).error?.code).toBe('signature-required');
    for (const text of ['Content-Type: text/plain\r\n\r\nabc', 'Content-Type: application/pkcs7-mime\r\n\r\nabc']) expect(parseAs2Message(headers('text/plain'), Buffer.from(text), receiver).payload!.toString()).toBe(text);
  });
});

describe('partner settings', () => {
  it('spells digests the old way on request', () => {
    const rfc = build(signedAndEncrypted());
    const old = build({ ...signedAndEncrypted(), compat: { digestStyle: 'sha256' } });
    expect(rfc.headers['Disposition-Notification-Options']).toBe('signed-receipt-protocol=optional, pkcs7-signature; signed-receipt-micalg=optional, sha-256');
    expect(old.headers['Disposition-Notification-Options']).toBe('signed-receipt-protocol=optional, pkcs7-signature; signed-receipt-micalg=optional, sha256');
    const signedOnly = (style: 'sha-256' | 'sha256') => build({ sign: { identity: alice, digest: 'sha256' }, compat: { digestStyle: style } }).headers['Content-Type'];
    expect(signedOnly('sha-256')).toContain('micalg=sha-256;');
    expect(signedOnly('sha256')).toContain('micalg=sha256;');
    expect(formatMic({ digest: 'sha256', value: 'x' })).toBe('x, sha-256');
    expect(formatMic({ digest: 'sha256', value: 'x' }, { digestStyle: 'sha256' })).toBe('x, sha256');
    // RFC 4130 knows only this form for SHA-1.
    for (const compat of [undefined, { digestStyle: 'sha-256' } as const]) expect(formatMic({ digest: 'sha1', value: 'x' }, compat)).toBe('x, sha1');
  });

  it('begins a signed and compressed message with a blank line, but only where the partner sees the signature first', () => {
    const start = (more: Partial<As2MessageInput>): string => build(more).body.subarray(0, 4).toString('latin1'); const signer = { sign: { identity: alice, digest: 'sha256' as const } };
    expect(start({ ...signer, compress: 'before-signing' })).toBe('\r\n--'); expect(start(signer)).toMatch(/^--/); expect(start({ ...signer, compress: 'after-signing' })).not.toMatch(/^\r\n/);
    const m = build({ ...signer, compress: 'before-signing' }); const received = parseAs2Message(m.headers, m.body, receiver);
    expect(received).toMatchObject({ signed: true, compressed: true, mic: m.mic }); expect(received.error).toBeUndefined(); expect(Buffer.compare(received.payload!, payload)).toBe(0);
  });

  it('sends Content-Transfer-Encoding as an HTTP header on request', () => {
    expect(build(signedAndEncrypted()).headers['Content-Transfer-Encoding']).toBeUndefined();
    expect(build({ ...signedAndEncrypted(), compat: { transferEncodingHeader: true } }).headers['Content-Transfer-Encoding']).toBe('binary');
  });

  it('sends base64 on request, with and without security', () => {
    for (const more of [{}, signedAndEncrypted(), { sign: { identity: alice, digest: 'sha256' as const } }]) {
      const m = build({ ...more, compat: { payloadEncoding: 'base64', signatureEncoding: 'binary' } });
      const received = parseAs2Message(m.headers, m.body, receiver);
      expect(received.error).toBeUndefined();
      expect(Buffer.compare(received.payload!, payload)).toBe(0);
      expect(m.mics).toContainEqual(received.mic);
    }
  });

  it('leaves the RFC 6211 attribute out unless asked', () => {
    const oid = Buffer.from('06092a864886f70d010934', 'hex');
    const has = (algorithmProtection?: boolean): boolean =>
      build({ sign: { identity: alice, digest: 'sha256' }, compat: { signatureEncoding: 'binary', ...(algorithmProtection && { algorithmProtection }) } }).body.includes(oid);
    expect([has(), has(true)]).toEqual([false, true]);
  });

  it('raises the version only for compression', () => {
    expect(build().headers['AS2-Version']).toBe('1.0');
    expect(build({ compress: 'before-signing' }).headers['AS2-Version']).toBe('1.1');
  });
});

describe('header safety', () => {
  const evil = 'x\r\nX-Evil: 1\r\n\r\nbody\u0000\u2028';

  it('no value can start a new header', () => {
    const m = build({ subject: evil, filename: evil, mdn: { notifyTo: evil } });
    for (const [name, value] of Object.entries(m.headers)) expect(`${name}: ${value}`).toMatch(/^[\x20-\x7e]+$/);
    const s = build({ filename: evil, sign: { identity: alice, digest: 'sha256' } });
    expect(s.body.toString('latin1')).not.toMatch(/^X-Evil/m);
    expect(codeOf(() => build({ from: 'a\r\nb' }))).toBe('as2-id-invalid');
    expect(codeOf(() => build({ messageId: '<a\r\nb>' }))).toBe('message-id-invalid');
    expect(codeOf(() => build({ contentType: 'nonsense' }))).toBe('content-type-invalid');
  });

  it('nor in an MDN, whatever the sender wrote', () => {
    const request: As2Received = { ...parseAs2Message(build().headers, payload), messageId: evil, subject: evil };
    const mdn = buildMdn({ request, disposition: { status: 'processed', modifier: 'error', text: evil }, text: evil });
    for (const [name, value] of Object.entries(mdn.headers)) expect(`${name}: ${value}`).toMatch(/^[\x20-\x7e]+$/);
    const fields = splitMultipart(mdn.body, parseValue(mdn.headers['Content-Type']).params.get('boundary'))[1]!.toString('latin1');
    expect(fields).not.toMatch(/^X-Evil/m);
  });

  it('formats and reads AS2 names', () => {
    for (const name of ['ABC', 'My Company', 'a"b\\c', '4012345000009', ';=']) expect(parseAs2Name(formatAs2Name(name))).toBe(name);
    expect(formatAs2Name('My Company')).toBe('"My Company"');
    for (const name of ['', ' ', 'ü', 'x'.repeat(129)]) expect(codeOf(() => formatAs2Name(name))).toBe('as2-id-invalid');
  });

  it('accepts only http and https for asynchronous MDNs', () => {
    expect(checkAsyncUrl('https://example.com/mdn?x=1').href).toBe('https://example.com/mdn?x=1');
    for (const url of ['mailto:a@example.com', 'file:///etc/passwd', 'ftp://example.com', 'javascript:1', 'example.com', '', 'http://user:pw@example.com/']) {
      expect(codeOf(() => checkAsyncUrl(url))).toBe('async-url-refused');
    }
    expect(codeOf(() => checkAsyncUrl('http://169.254.169.254/', (u) => u.hostname === 'example.com'))).toBe('async-url-refused');
    expect(codeOf(() => build({ mdn: { asyncUrl: 'mailto:x@y' } }))).toBe('async-url-refused');
  });

  it('makes file names harmless', () => {
    expect(safeFilename('../../etc/passwd')).toBe('passwd');
    expect(safeFilename('C:\\Windows\\x.edi')).toBe('x.edi');
    expect(safeFilename('a:b*c?.edi')).toBe('a_b_c_.edi');
    expect(safeFilename('NUL.txt')).toBe('_NUL.txt');
    expect(safeFilename('x\u202eide.exe')).toBe('x_ide.exe');
    for (const name of ['..', '/', '', undefined, '. .']) expect(safeFilename(name)).toBeUndefined();
  });
});

describe('MIME details', () => {
  it('reads parameters in every form', () => {
    const p = (text: string) => Object.fromEntries(parseValue(text).params);
    expect(p('a/b; x=1; y="a;b=\\"c\\""; Z = q ')).toEqual({ x: '1', y: 'a;b="c"', z: 'q' });
    expect(p("attachment; filename=\"_.edi\"; filename*=UTF-8''%C5%9F.edi")).toEqual({ filename: 'ş.edi' });
    expect(p("x; name*1*=%20b; name*0*=iso-8859-9'tr'%FE")).toEqual({ name: 'ş b' });
    expect(p('x; name*0="long"; name*1=" name"')).toEqual({ name: 'long name' });
  });

  it('encodes and decodes text', () => {
    const text = 'Çok uzun bir konu satırı, İstanbul ve Ağrı arasında gidip gelen parçalar için 🚚';
    expect(encodeText(text)).toMatch(/^[\x21-\x7e ]+$/);
    expect(decodeText(encodeText(text))).toBe(text);
    expect(decodeText('=?iso-8859-1?Q?M=FCller_=3D?= AG')).toBe('Müller = AG');
    expect(decodeText('=?unknown-x?B?AAAA?=')).toBe('=?unknown-x?B?AAAA?=');
  });

  it('splits parts by whole boundary lines only', () => {
    const parts = (body: string): string[] => splitMultipart(Buffer.from(body), 'b').map(String);
    expect(parts('--b\r\none\r\n--bb\r\nx--b\r\n--b\r\n\r\n--b--')).toEqual(['one\r\n--bb\r\nx--b', '']);
    expect(parts('--b  \none\n\n--b--\n')).toEqual(['one\n']);
    expect(() => parts('--b\r\none')).toThrow(As2Error);
    expect(() => parts('')).toThrow(As2Error);
  });

  it('separates headers and body', () => {
    const e = (text: string) => { const { headers, body } = parseEntity(Buffer.from(text)); return [Object.fromEntries(headers), body.toString()]; };
    expect(e('A: 1\r\n b\r\nA: 2\r\n\r\nbody\r\n')).toEqual([{ a: '1 b' }, 'body\r\n']);
    expect(e('A: 1\n\nbody')).toEqual([{ a: '1' }, 'body']);
    expect(e('\r\nbody')).toEqual([{}, 'body']);
    expect(e("UNA:+.? 'UNB+x'\r\n\r\ny")).toEqual([{}, "UNA:+.? 'UNB+x'\r\n\r\ny"]);
  });
});

describe('MDNs', () => {
  const receive = (more: Partial<As2MessageInput> = signedAndEncrypted()) => {
    const message = build(more);
    return { message, received: parseAs2Message(message.headers, message.body, receiver) };
  };

  it('finds every deviation', () => {
    const { message, received } = receive();
    const expected = { messageId: message.messageId, mics: message.mics };
    const check = (input: Partial<Parameters<typeof buildMdn>[0]>, options = {}) => {
      const mdn = buildMdn({ request: received, identity: bob, ...input });
      return parseMdn(mdn.headers, mdn.body, { trusted: [bob.cert], requireSigned: true, expected, ...options });
    };
    expect(check({})).toMatchObject({ ok: true, micMatch: 'match' });
    expect(check({ signed: false }).error?.code).toBe('mdn-not-signed');
    expect(check({ identity: mallory }).error?.code).toBe('mdn-signer-untrusted');
    expect(check({ request: { ...received, messageId: '<other@x>' } }).error?.code).toBe('mdn-message-id-mismatch');
    expect(check({ request: { ...received, mic: { digest: 'sha256', value: 'AAAA' } } })).toMatchObject({ ok: false, micMatch: 'mismatch', error: { code: 'mdn-mic-mismatch' } });
    expect(check({}, { expected: { mics: [{ digest: 'sha1', value: 'x' }] } })).toMatchObject({ ok: false, micMatch: 'other-digest', error: { code: 'mdn-mic-digest' } });
    const { mic: _, ...withoutMic } = received;
    expect(check({ request: withoutMic }).error?.code).toBe('mdn-mic-missing');
    expect(check({ request: withoutMic, signed: false }, { requireSigned: false })).toMatchObject({ ok: true, micMatch: 'missing' });
    expect(check({ disposition: { status: 'processed', modifier: 'warning', text: 'duplicate-document' } })).toMatchObject({ ok: true, disposition: { modifier: 'warning', text: 'duplicate-document' } });
    expect(check({ disposition: { status: 'failed', modifier: 'failure', text: 'unsupported format' } }).error?.code).toBe('mdn-negative');
  });

  it('notices a changed signed MDN', () => {
    const { message, received } = receive();
    const mdn = buildMdn({ request: { ...received, error: { code: 'x', detail: 'x', disposition: { status: 'processed', modifier: 'error', text: 'decryption-failed' } } }, identity: bob });
    const forged = Buffer.from(mdn.body.toString('latin1').replace('processed/error: decryption-failed', 'processed'), 'latin1');
    expect(parseMdn(mdn.headers, forged, { trusted: [bob.cert], expected: { mics: message.mics } }).error?.code).toBe('mdn-digest-mismatch');
  });

  it('reads the forms other software writes', () => {
    const mdn = (disposition: string, mic: string) => parseMdn(
      { 'Content-Type': 'multipart/report; Report-Type="disposition-notification"; boundary=q' },
      Buffer.from(`--q\r\n\r\nHello\r\n--q\r\nContent-Type: message/disposition-notification\r\nContent-Transfer-Encoding: 7bit\r\n\r\nReporting-UA: x\r\n\r\noriginal-message-id: 1@x\r\nDisposition: ${disposition}\r\nReceived-content-MIC: ${mic}\r\n\r\n--q--`),
      { expected: { messageId: '<1@x>', mics: [{ digest: 'sha1', value: 'abc=' }] } });
    expect(mdn('automatic-action/mdn-sent-automatically; processed', 'abc=,SHA1')).toMatchObject({ ok: true, text: 'Hello' });
    expect(mdn('automatic-action/MDN-sent-automatically;processed/Warning: duplicate-document', 'abc=, sha-1').ok).toBe(true);
    for (const bad of ['processed/Error: authentication-failed', 'failed/Failure: unsupported format', 'processed/error', 'failed', 'displayed', 'processed/strange']) {
      expect(mdn(`automatic-action/MDN-sent-automatically; ${bad}`, 'abc=, sha1').error?.code).toBe('mdn-negative');
    }
    expect(mdn('nonsense', 'abc=, sha1').error?.code).toBe('mdn-malformed');
    expect(parseDisposition('a/b; processed/error: x: y')).toEqual({ status: 'processed', modifier: 'error', text: 'x: y' });
  });

  it('copes with something that is no MDN', () => {
    expect(parseMdn({}, new Uint8Array(0)).error?.code).toBe('mdn-missing');
    expect(parseMdn({ 'content-type': 'text/html' }, Buffer.from('<html>')).error?.code).toBe('mdn-missing');
    expect(parseMdn({ 'content-type': 'multipart/report; boundary=x' }, Buffer.from('--x')).error?.code).toBe('mdn-malformed');
    expect(kindOfAs2({ 'content-type': 'multipart/signed' }, Buffer.from('x'))).toBe('message');
  });

  it('needs a certificate for a signed MDN', () => {
    expect(codeOf(() => buildMdn({ request: receive().received }))).toBe('mdn-identity-missing');
  });

  it('exposes the asynchronous address and the key for duplicates', () => {
    const { message, received } = receive({ mdn: { asyncUrl: 'http://example.com/mdn' } });
    expect(buildMdn({ request: received }).asyncUrl).toBe('http://example.com/mdn');
    expect(received.dedupKey).toBe(`alice\n${message.messageId}`);
    expect(readAs2Envelope(message.headers).dedupKey).toBe(received.dedupKey);
  });

  it('reads a MIC', () => {
    expect(parseMic('7v7F++fQaNB1sVLFtMRp+dF+eG4=, sha1')).toEqual({ digest: 'sha1', value: '7v7F++fQaNB1sVLFtMRp+dF+eG4=' });
    expect(parseMic(' ab\t cd= ,"SHA-256" ')).toEqual({ digest: 'sha256', value: 'abcd=' });
    for (const bad of [undefined, '', 'abc', 'abc, md5', ', sha1', 'a b;, sha1', `a${' '.repeat(60_000)}b`]) expect(parseMic(bad)).toBeUndefined();
  });
});

describe.skipIf(!hasOpenssl)('against OpenSSL S/MIME', () => {
  let box: Sandbox;
  let peer: Identity;
  const entity = Buffer.from('Content-Type: application/EDIFACT\r\nContent-Transfer-Encoding: binary\r\n\r\nUNB+1\'\r\nUNZ\'');
  beforeAll(() => {
    box = new Sandbox();
    box.openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'peer.key', '-out', 'peer.pem', '-subj', '/CN=peer', '-days', '30');
    peer = { cert: new X509Certificate(box.read('peer.pem')).raw, key: createPrivateKey(box.read('peer.key')) };
    box.write('entity', entity);
  });
  afterAll(() => box?.remove());

  /** With -binary alone OpenSSL expects LF at the boundaries. */
  const SMIME = ['-binary', '-crlfeol', '-inform', 'SMIME'];
  /** OpenSSL writes a mail: header lines, empty line, body. */
  const asHttp = (mail: Buffer): { headers: HeadersInput; body: Buffer } => {
    const { headers, body } = parseEntity(mail);
    return { headers: { ...Object.fromEntries(headers), 'as2-from': 'peer', 'as2-to': 'bob', 'message-id': '<1@x>' }, body };
  };

  it.each(['-crlfeol', '-binary'])('reads its multipart/signed (%s)', (flag) => {
    box.openssl('cms', '-sign', '-binary', flag, '-md', 'sha256', '-in', 'entity', '-signer', 'peer.pem', '-inkey', 'peer.key', '-outform', 'SMIME', '-out', 'mail');
    const { headers, body } = asHttp(box.read('mail'));
    const received = parseAs2Message(headers, body, { trusted: [peer.cert] });
    expect(received.error).toBeUndefined();
    expect(received.mic).toEqual(calculateMic(entity, 'sha256'));
    expect(received.payload!.toString()).toBe("UNB+1'\r\nUNZ'");
  });

  it('lets it verify and decrypt our messages', () => {
    const mail = (m: ReturnType<typeof build>): Buffer => Buffer.concat([Buffer.from(`MIME-Version: 1.0\r\nContent-Type: ${m.headers['Content-Type']}\r\n\r\n`), m.body]);
    const signed = build({ sign: { identity: peer, digest: 'sha256' } });
    box.write('ours', mail(signed));
    box.openssl('cms', '-verify', ...SMIME, '-in', 'ours', '-CAfile', 'peer.pem', '-purpose', 'any', '-out', 'verified');
    expect(calculateMic(box.read('verified'), 'sha256')).toEqual(signed.mic);

    const sealed = build({ sign: { identity: peer, digest: 'sha256' }, encrypt: { recipients: [peer.cert], cipher: 'aes256-cbc' } });
    box.write('sealed.der', sealed.body);
    box.openssl('cms', '-decrypt', '-binary', '-inform', 'DER', '-in', 'sealed.der', '-recip', 'peer.pem', '-inkey', 'peer.key', '-out', 'opened');
    box.openssl('cms', '-verify', ...SMIME, '-in', 'opened', '-CAfile', 'peer.pem', '-purpose', 'any', '-out', 'verified');
    expect(calculateMic(box.read('verified'), 'sha256')).toEqual(sealed.mic);
  });

  it('lets it verify our signed MDN', () => {
    const m = build({ mdn: { signed: true } });
    const mdn = buildMdn({ request: parseAs2Message(m.headers, m.body), identity: peer });
    box.write('mdn', Buffer.concat([Buffer.from(`MIME-Version: 1.0\r\nContent-Type: ${mdn.headers['Content-Type']}\r\n\r\n`), mdn.body]));
    box.openssl('cms', '-verify', ...SMIME, '-in', 'mdn', '-CAfile', 'peer.pem', '-purpose', 'any', '-out', 'verified');
    expect(box.read('verified').toString()).toContain('Disposition: automatic-action/MDN-sent-automatically; processed\r\n');
  });
});
