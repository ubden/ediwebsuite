/**
 * Command codec of ODETTE-FTP (RFC 5024 section 5.3), driven by one table.
 *
 * Level 5 is OFTP 2.0 as printed in RFC 5024. Level 4 is OFTP 1.4: RFC 2204 (1.3) with the changes that RFC 5024
 * section 1.2 lists for 1.4 (extended date and time, NERP, reason 14). The 1.4 document itself is not public. The
 * derived lengths (SFID 128, EERP 106, NERP 128, EFID 22, SFPA 10) agree with an independent implementation that
 * was tested against a 1.4 peer (https://github.com/mvslovers/oftpd, MIT, internals/interop.md).
 *
 * Every field is validated. Digits are digits and dates are dates, so that no field can smuggle in a path or a
 * control character. The tolerances are listed here and nowhere else:
 *  - CR fields accept 0x0D and 0x8D (RFC).
 *  - Reserved fields are ignored on input (reserved for future use) and written as spaces.
 *  - Reason texts with broken UTF-8 or control characters are cleaned, so that a bad text never hides the reason.
 *  - File names may contain `_`: the names of the Odette certificate exchange (ODETTE_CERTIFICATE_REQUEST) need it.
 *  - `relaxedText` also allows other printable ASCII in file name, user data and password.
 */
import { IDENTIFIER_PATTERN, trimTrailingSpaces } from './odette-id.ts';

export type FileFormat = 'F' | 'V' | 'U' | 'T';
export type Capability = 'S' | 'R' | 'B';
/** The levels this implementation speaks: 4 = OFTP 1.4, 5 = OFTP 2.0. */
export type OftpLevel = 4 | 5;

export interface SsrmCommand { cmd: 'SSRM' }
export interface SsidCommand {
  cmd: 'SSID';
  /** Release level as sent: 1 = 1.2, 2 = 1.3, 4 = 1.4, 5 = 2.0. */
  level: number;
  code: string;
  password: string;
  bufferSize: number;
  capability: Capability;
  compression: boolean;
  restart: boolean;
  specialLogic: boolean;
  credit: number;
  /** Always false up to level 4, where the field does not exist. */
  authentication: boolean;
  user: string;
}
export interface SecdCommand { cmd: 'SECD' }
export interface AuchCommand { cmd: 'AUCH'; challenge: Uint8Array }
export interface AurpCommand { cmd: 'AURP'; response: Uint8Array }
export interface SfidCommand {
  cmd: 'SFID';
  name: string;
  /** CCYYMMDD */
  date: string;
  /** HHMMSScccc */
  time: string;
  user: string;
  destination: string;
  originator: string;
  format: FileFormat;
  recordLength: number;
  /** Size of the transmitted file in 1024 byte blocks, an estimate. */
  size: number;
  /** Size of the original file in 1024 byte blocks, 0 = unknown. */
  originalSize: number;
  /** Records (F, V) or 1024 byte blocks (U, T, and every secured or compressed file). */
  restart: number;
  /** 0 none, 1 encrypted, 2 signed, 3 both. */
  security: number;
  cipherSuite: number;
  compressed: boolean;
  enveloped: boolean;
  signedReceipt: boolean;
  description: string;
}
export interface SfpaCommand { cmd: 'SFPA'; restart: number }
export interface SfnaCommand { cmd: 'SFNA'; reason: number; retry: boolean; text: string }
export interface DataCommand { cmd: 'DATA'; payload: Uint8Array }
export interface CdtCommand { cmd: 'CDT' }
export interface EfidCommand { cmd: 'EFID'; records: number; bytes: number }
export interface EfpaCommand { cmd: 'EFPA'; changeDirection: boolean }
export interface EfnaCommand { cmd: 'EFNA'; reason: number; text: string }
export interface EsidCommand { cmd: 'ESID'; reason: number; text: string }
export interface CdCommand { cmd: 'CD' }
export interface EerpCommand {
  cmd: 'EERP';
  name: string;
  date: string;
  time: string;
  user: string;
  /** Originator of the file: the direction is reversed compared with the SFID. */
  destination: string;
  /** Final recipient of the file, who creates the EERP. */
  originator: string;
  hash: Uint8Array;
  signature: Uint8Array;
}
export interface NerpCommand {
  cmd: 'NERP';
  name: string;
  date: string;
  time: string;
  destination: string;
  originator: string;
  creator: string;
  reason: number;
  text: string;
  hash: Uint8Array;
  signature: Uint8Array;
}
export interface RtrCommand { cmd: 'RTR' }

export type OftpCommand =
  | SsrmCommand | SsidCommand | SecdCommand | AuchCommand | AurpCommand | SfidCommand | SfpaCommand | SfnaCommand
  | DataCommand | CdtCommand | EfidCommand | EfpaCommand | EfnaCommand | EsidCommand | CdCommand | EerpCommand
  | NerpCommand | RtrCommand;
export type CommandName = OftpCommand['cmd'];

/** What went wrong, and the ESID reason that RFC 5024 section 5.3.11 assigns to it. */
export class OftpCodecError extends Error {
  readonly code: 'unknown-command' | 'length' | 'field';
  readonly esid: 1 | 6 | 7;
  /** Field name as in the RFC, for example SFIDDATE. */
  readonly field: string | undefined;
  readonly offset: number | undefined;
  constructor(code: 'unknown-command' | 'length' | 'field', message: string, field?: string, offset?: number) {
    super(message);
    this.name = 'OftpCodecError';
    this.code = code;
    this.esid = code === 'unknown-command' ? 1 : code === 'length' ? 7 : 6;
    this.field = field;
    this.offset = offset;
  }
}

type Kind =
  | 'const' //    fixed text
  | 'cr' //       0x0D or 0x8D
  | 'reserved' // spaces, ignored on input
  | 'id' //       X(n), must not be empty
  | 'x' //        X(n)
  | 'dsn' //      X(n), must not be empty, `_` allowed
  | 'password'
  | 'date' //     9(8) CCYYMMDD, stays a string
  | 'time' //     9(10) HHMMSScccc, stays a string
  | 'num' //      9(n)
  | 'flag' //     Y or N
  | 'bit' //      0 or 1 as digit
  | 'choice' //   one of a list of characters
  | 'text' //     9(3) length + UTF-8
  | 'reason' //   9(3) length + UTF-8, cleaned on input, cut on output
  | 'bin' //      U(2) length + bytes
  | 'raw' //      U(n), fixed length
  | 'rest'; //    everything up to the end of the buffer

interface FieldDef {
  /** RFC name without the command prefix. */
  rfc: string;
  prop?: string;
  kind: Kind;
  /** Length at level 5 and at level 4. 0 = the field does not exist at that level. */
  l5: number;
  l4: number;
  min?: number;
  max?: number;
  values?: string;
  /** Value at level 4, when the field does not exist there. */
  absent?: unknown;
}
interface CommandDef {
  code: string;
  minLevel: OftpLevel;
  fields: FieldDef[];
}

const f = (rfc: string, prop: string, kind: Kind, l5: number, l4 = l5, extra: Partial<FieldDef> = {}): FieldDef =>
  ({ rfc, prop, kind, l5, l4, ...extra });
const reserved = (rfc: string, l5: number, l4 = l5): FieldDef => ({ rfc, kind: 'reserved', l5, l4 });
const cr = (): FieldDef => ({ rfc: 'CR', kind: 'cr', l5: 1, l4: 1 });
const NO_BYTES = new Uint8Array(0);

const COMMANDS: Record<CommandName, CommandDef> = {
  SSRM: { code: 'I', minLevel: 4, fields: [{ rfc: 'MSG', kind: 'const', l5: 17, l4: 17, values: 'ODETTE FTP READY ' }, cr()] },
  SSID: {
    code: 'X', minLevel: 4,
    fields: [
      f('LEV', 'level', 'num', 1, 1, { min: 1 }),
      f('CODE', 'code', 'id', 25),
      f('PSWD', 'password', 'password', 8),
      f('SDEB', 'bufferSize', 'num', 5, 5, { min: 128 }),
      f('SR', 'capability', 'choice', 1, 1, { values: 'SRB' }),
      f('CMPR', 'compression', 'flag', 1),
      f('REST', 'restart', 'flag', 1),
      f('SPEC', 'specialLogic', 'flag', 1),
      f('CRED', 'credit', 'num', 3, 3, { min: 1 }),
      f('AUTH', 'authentication', 'flag', 1, 0, { absent: false }),
      reserved('RSV1', 4, 5),
      f('USER', 'user', 'x', 8),
      cr(),
    ],
  },
  SECD: { code: 'J', minLevel: 5, fields: [] },
  AUCH: { code: 'A', minLevel: 5, fields: [f('CHAL', 'challenge', 'bin', 2)] },
  AURP: { code: 'S', minLevel: 5, fields: [f('RSP', 'response', 'raw', 20)] },
  SFID: {
    code: 'H', minLevel: 4,
    fields: [
      f('DSN', 'name', 'dsn', 26),
      reserved('RSV1', 3),
      f('DATE', 'date', 'date', 8),
      f('TIME', 'time', 'time', 10),
      f('USER', 'user', 'x', 8),
      f('DEST', 'destination', 'id', 25),
      f('ORIG', 'originator', 'id', 25),
      f('FMT', 'format', 'choice', 1, 1, { values: 'FVUT' }),
      f('LRECL', 'recordLength', 'num', 5),
      f('FSIZ', 'size', 'num', 13, 7),
      f('OSIZ', 'originalSize', 'num', 13, 0, { absent: 0 }),
      f('REST', 'restart', 'num', 17, 9),
      f('SEC', 'security', 'num', 2, 0, { max: 3, absent: 0 }),
      f('CIPH', 'cipherSuite', 'num', 2, 0, { absent: 0 }),
      f('COMP', 'compressed', 'bit', 1, 0, { absent: false }),
      f('ENV', 'enveloped', 'bit', 1, 0, { absent: false }),
      f('SIGN', 'signedReceipt', 'flag', 1, 0, { absent: false }),
      f('DESC', 'description', 'text', 3, 0, { absent: '' }),
    ],
  },
  SFPA: { code: '2', minLevel: 4, fields: [f('ACNT', 'restart', 'num', 17, 9)] },
  SFNA: {
    code: '3', minLevel: 4,
    fields: [f('REAS', 'reason', 'num', 2), f('RRTR', 'retry', 'flag', 1), f('REAST', 'text', 'reason', 3, 0, { absent: '' })],
  },
  DATA: { code: 'D', minLevel: 4, fields: [f('BUF', 'payload', 'rest', 1)] },
  CDT: { code: 'C', minLevel: 4, fields: [reserved('RSV1', 2)] },
  EFID: { code: 'T', minLevel: 4, fields: [f('RCNT', 'records', 'num', 17, 9), f('UCNT', 'bytes', 'num', 17, 12)] },
  EFPA: { code: '4', minLevel: 4, fields: [f('CD', 'changeDirection', 'flag', 1)] },
  EFNA: { code: '5', minLevel: 4, fields: [f('REAS', 'reason', 'num', 2), f('REAST', 'text', 'reason', 3, 0, { absent: '' })] },
  ESID: { code: 'F', minLevel: 4, fields: [f('REAS', 'reason', 'num', 2), f('REAST', 'text', 'reason', 3, 0, { absent: '' }), cr()] },
  CD: { code: 'R', minLevel: 4, fields: [] },
  EERP: {
    code: 'E', minLevel: 4,
    fields: [
      f('DSN', 'name', 'dsn', 26),
      reserved('RSV1', 3),
      f('DATE', 'date', 'date', 8),
      f('TIME', 'time', 'time', 10),
      f('USER', 'user', 'x', 8),
      f('DEST', 'destination', 'id', 25),
      f('ORIG', 'originator', 'id', 25),
      f('HSH', 'hash', 'bin', 2, 0, { absent: NO_BYTES }),
      f('SIG', 'signature', 'bin', 2, 0, { absent: NO_BYTES }),
    ],
  },
  NERP: {
    code: 'N', minLevel: 4,
    fields: [
      f('DSN', 'name', 'dsn', 26),
      reserved('RSV1', 6),
      f('DATE', 'date', 'date', 8),
      f('TIME', 'time', 'time', 10),
      f('DEST', 'destination', 'id', 25),
      f('ORIG', 'originator', 'id', 25),
      f('CREA', 'creator', 'id', 25),
      f('REAS', 'reason', 'num', 2),
      f('REAST', 'text', 'reason', 3, 0, { absent: '' }),
      f('HSH', 'hash', 'bin', 2, 0, { absent: NO_BYTES }),
      f('SIG', 'signature', 'bin', 2, 0, { absent: NO_BYTES }),
    ],
  },
  RTR: { code: 'P', minLevel: 4, fields: [] },
};

const BY_CODE = new Map<number, CommandName>(
  Object.entries(COMMANDS).map(([name, def]) => [def.code.charCodeAt(0), name as CommandName]),
);

export interface CodecOptions {
  /** Accept (and write) any printable ASCII in file name, user data and password, for peers outside the RFC. */
  relaxedText?: boolean;
}

const PRINTABLE = /^[\x20-\x7e]*$/;
const DSN_PATTERN = /^[0-9A-Z/\-.&()_ ]*$/;
const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export const isFileDate = (s: string): boolean => {
  if (!/^[0-9]{8}$/.test(s)) return false;
  const month = Number(s.slice(4, 6));
  const day = Number(s.slice(6, 8));
  return month >= 1 && month <= 12 && day >= 1 && day <= DAYS[month - 1]!;
};
export const isFileTime = (s: string): boolean =>
  /^[0-9]{10}$/.test(s) && Number(s.slice(0, 2)) < 24 && Number(s.slice(2, 4)) < 60 && Number(s.slice(4, 6)) < 60;

function textAllowed(kind: Kind, value: string, relaxed: boolean): boolean {
  if (relaxed && (kind === 'dsn' || kind === 'x' || kind === 'password')) return PRINTABLE.test(value);
  return (kind === 'dsn' ? DSN_PATTERN : IDENTIFIER_PATTERN).test(value);
}

/** Cuts a text to a number of UTF-8 bytes without breaking a character. */
export function clipUtf8(text: string, maxBytes: number): Buffer {
  const all = Buffer.from(text, 'utf8');
  if (all.length <= maxBytes) return all;
  let end = maxBytes;
  while (end > 0 && (all[end]! & 0xc0) === 0x80) end--;
  return all.subarray(0, end);
}
const cleanText = (bytes: Uint8Array): string =>
  // eslint-disable-next-line no-control-regex
  Buffer.from(bytes).toString('utf8').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();

const layoutLevel = (level: number): OftpLevel => (level >= 5 ? 5 : 4);
const width = (d: FieldDef, level: OftpLevel): number => (level === 5 ? d.l5 : d.l4);

/** The command name of an exchange buffer, or null when the first octet is unknown. */
export const commandName = (buffer: Uint8Array): CommandName | null =>
  (buffer.length ? BY_CODE.get(buffer[0]!) : undefined) ?? null;

/** Decodes one exchange buffer. `level` is the negotiated level; an SSID carries its own. */
export function decodeCommand(buffer: Uint8Array, level: number, options: CodecOptions = {}): OftpCommand {
  const name = commandName(buffer);
  const lev = name === 'SSID' && buffer.length > 1 ? layoutLevel(buffer[1]! - 0x30) : layoutLevel(level);
  const def = name ? COMMANDS[name] : undefined;
  if (!name || !def || def.minLevel > lev) {
    const octet = buffer.length ? `0x${buffer[0]!.toString(16).padStart(2, '0')}` : 'nothing';
    throw new OftpCodecError('unknown-command', `Unknown command ${octet} at level ${lev}`, undefined, 0);
  }
  const bytes = Buffer.from(buffer.buffer, buffer.byteOffset, buffer.length);
  const out: Record<string, unknown> = { cmd: name };
  let pos = 1;
  let field = '';
  const take = (n: number): Buffer => {
    if (pos + n > bytes.length) {
      throw new OftpCodecError('length', `${name} is too short: ${field} needs ${n} octets at offset ${pos}, the buffer has ${bytes.length}`, field, pos);
    }
    pos += n;
    return bytes.subarray(pos - n, pos);
  };
  const bad = (what: string, at: number): never => {
    throw new OftpCodecError('field', `${field} at offset ${at}: ${what}`, field, at);
  };
  const digits = (n: number): number => {
    const at = pos;
    const raw = take(n);
    let value = 0;
    for (const b of raw) {
      if (b < 0x30 || b > 0x39) bad('must contain digits only', at);
      value = value * 10 + (b - 0x30);
    }
    if (!Number.isSafeInteger(value)) bad('number is too large', at);
    return value;
  };

  for (const d of def.fields) {
    const n = width(d, lev);
    field = name + d.rfc;
    const at = pos;
    if (n === 0) {
      if (d.prop) out[d.prop] = d.absent;
      continue;
    }
    let value: unknown;
    switch (d.kind) {
      case 'const':
        if (take(n).toString('latin1') !== d.values) bad(`must be '${d.values}'`, at);
        break;
      case 'cr': {
        const b = take(1)[0]!;
        if (b !== 0x0d && b !== 0x8d) bad('must be a carriage return', at);
        break;
      }
      case 'reserved':
        take(n);
        break;
      case 'id': case 'x': case 'dsn': case 'password': {
        const s = trimTrailingSpaces(take(n).toString('latin1'));
        if (!textAllowed(d.kind, s, options.relaxedText === true)) bad('contains a character that is not allowed', at);
        if (s === '' && (d.kind === 'id' || d.kind === 'dsn')) bad('must not be empty', at);
        value = s;
        break;
      }
      case 'date':
      case 'time': {
        const s = take(n).toString('latin1');
        if (d.kind === 'date' ? !isFileDate(s) : !isFileTime(s)) {
          bad(d.kind === 'date' ? 'must be a date CCYYMMDD' : 'must be a time HHMMSScccc', at);
        }
        value = s;
        break;
      }
      case 'num': {
        const v = digits(n);
        if (v < (d.min ?? 0)) bad(`must be at least ${d.min}`, at);
        if (d.max !== undefined && v > d.max) bad(`must be at most ${d.max}`, at);
        value = v;
        break;
      }
      case 'flag': {
        const c = String.fromCharCode(take(1)[0]!);
        if (c !== 'Y' && c !== 'N') bad('must be Y or N', at);
        value = c === 'Y';
        break;
      }
      case 'bit': {
        const v = digits(1);
        if (v > 1) bad('must be 0 or 1', at);
        value = v === 1;
        break;
      }
      case 'choice': {
        const c = String.fromCharCode(take(1)[0]!);
        if (!d.values!.includes(c)) bad(`must be one of ${[...d.values!].join(', ')}`, at);
        value = c;
        break;
      }
      case 'text': {
        const raw = take(digits(n));
        try {
          value = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw);
        } catch {
          bad('is not valid UTF-8', at);
        }
        break;
      }
      case 'reason':
        value = cleanText(take(digits(n)));
        break;
      case 'bin':
        value = Uint8Array.from(take(take(2).readUInt16BE(0)));
        break;
      case 'raw':
        value = Uint8Array.from(take(n));
        break;
      case 'rest':
        value = take(bytes.length - pos);
        break;
    }
    if (d.prop) out[d.prop] = value;
  }
  if (pos !== bytes.length) {
    throw new OftpCodecError('length', `${name} has ${bytes.length - pos} unexpected octets at the end`, undefined, pos);
  }
  if (name === 'SFID' && lev === 4) out['originalSize'] = out['size'];
  return out as unknown as OftpCommand;
}

/** Encodes one command into an exchange buffer. Throws OftpCodecError when a value does not fit. */
export function encodeCommand(command: OftpCommand, level: number, options: CodecOptions = {}): Buffer {
  const name = command.cmd;
  const lev = command.cmd === 'SSID' ? layoutLevel(command.level) : layoutLevel(level);
  const def = COMMANDS[name];
  if (def.minLevel > lev) throw new OftpCodecError('unknown-command', `${name} does not exist at level ${lev}`);
  const values = command as unknown as Record<string, unknown>;
  const parts: Buffer[] = [Buffer.from(def.code, 'latin1')];
  for (const d of def.fields) {
    const n = width(d, lev);
    if (n === 0) continue;
    const field = name + d.rfc;
    const bad = (what: string): never => {
      throw new OftpCodecError('field', `${field}: ${what}`, field);
    };
    const v = d.prop ? values[d.prop] : undefined;
    const digits = (value: number, size: number): Buffer => {
      const s = String(value);
      if (!Number.isSafeInteger(value) || value < (d.min ?? 0) || value > (d.max ?? Infinity) || s.length > size) {
        bad(`${value} does not fit`);
      }
      return Buffer.from(s.padStart(size, '0'), 'latin1');
    };
    switch (d.kind) {
      case 'const': parts.push(Buffer.from(d.values!, 'latin1')); break;
      case 'cr': parts.push(Buffer.from([0x0d])); break;
      case 'reserved': parts.push(Buffer.alloc(n, 0x20)); break;
      case 'id': case 'x': case 'dsn': case 'password': {
        const s = trimTrailingSpaces(v as string);
        if (s.length > n) bad(`is longer than ${n} characters`);
        if (!textAllowed(d.kind, s, options.relaxedText === true)) bad('contains a character that is not allowed');
        if (s === '' && (d.kind === 'id' || d.kind === 'dsn')) bad('must not be empty');
        parts.push(Buffer.from(s.padEnd(n, ' '), 'latin1'));
        break;
      }
      case 'date':
        if (!isFileDate(v as string)) bad('must be a date CCYYMMDD');
        parts.push(Buffer.from(v as string, 'latin1'));
        break;
      case 'time':
        if (!isFileTime(v as string)) bad('must be a time HHMMSScccc');
        parts.push(Buffer.from(v as string, 'latin1'));
        break;
      case 'num': parts.push(digits(v as number, n)); break;
      case 'flag': parts.push(Buffer.from(v ? 'Y' : 'N', 'latin1')); break;
      case 'bit': parts.push(Buffer.from(v ? '1' : '0', 'latin1')); break;
      case 'choice':
        if (typeof v !== 'string' || v.length !== 1 || !d.values!.includes(v)) bad(`must be one of ${[...d.values!].join(', ')}`);
        parts.push(Buffer.from(v as string, 'latin1'));
        break;
      case 'text': case 'reason': {
        const raw = d.kind === 'reason' ? clipUtf8(v as string, 999) : Buffer.from(v as string, 'utf8');
        parts.push(digits(raw.length, 3), raw);
        break;
      }
      case 'bin': {
        const raw = v as Uint8Array;
        if (raw.length > 0xffff) bad('is longer than 65535 octets');
        const len = Buffer.alloc(2);
        len.writeUInt16BE(raw.length);
        parts.push(len, Buffer.from(raw));
        break;
      }
      case 'raw':
        if ((v as Uint8Array).length !== n) bad(`must have ${n} octets`);
        parts.push(Buffer.from(v as Uint8Array));
        break;
      case 'rest': parts.push(Buffer.from(v as Uint8Array)); break;
    }
  }
  return Buffer.concat(parts);
}

/** Readable fields of a command for the session log, with RFC names. Passwords and challenge responses are masked. */
export function describeCommand(command: OftpCommand, level: number): Record<string, string | number | boolean> {
  const values = command as unknown as Record<string, unknown>;
  const lev = command.cmd === 'SSID' ? layoutLevel(command.level) : layoutLevel(level);
  const out: Record<string, string | number | boolean> = {};
  for (const d of COMMANDS[command.cmd].fields) {
    if (!d.prop || width(d, lev) === 0) continue;
    const v = values[d.prop];
    const key = command.cmd + d.rfc;
    if (d.kind === 'password' || d.kind === 'raw') out[key] = '***';
    else if (v instanceof Uint8Array) out[key] = d.rfc === 'HSH' ? Buffer.from(v).toString('hex') : `${v.length} octets`;
    else out[key] = v as string | number | boolean;
  }
  return out;
}

/** The octets of an exchange buffer for a raw trace, with passwords and challenge responses replaced by `*`. */
export function maskSecrets(buffer: Uint8Array): Buffer {
  const copy = Buffer.from(buffer);
  const name = commandName(buffer);
  if (name === 'SSID') copy.fill(0x2a, Math.min(27, copy.length), Math.min(35, copy.length));
  else if (name === 'AURP') copy.fill(0x2a, 1);
  return copy;
}
