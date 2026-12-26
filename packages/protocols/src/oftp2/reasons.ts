/**
 * Reason codes of RFC 5024 sections 5.3.5, 5.3.10, 5.3.11 and 5.3.14.
 * The keys are stable identifiers for translation, the wording for users lives in the user interface.
 */

/** ESID: why a session ended. */
export const SESSION_REASONS = {
  0: 'normal',
  1: 'command-not-recognised',
  2: 'protocol-violation',
  3: 'user-code-not-known',
  4: 'invalid-password',
  5: 'emergency-close',
  6: 'invalid-data',
  7: 'buffer-size-error',
  8: 'resources-not-available',
  9: 'time-out',
  10: 'incompatible-mode',
  11: 'invalid-challenge-response',
  12: 'authentication-incompatible',
  99: 'unspecified',
} as const satisfies Record<number, string>;

/** SFNA and EFNA: why a file was refused. 21 to 23 exist only in EFNA. */
export const FILE_REASONS = {
  1: 'invalid-file-name',
  2: 'invalid-destination',
  3: 'invalid-origin',
  4: 'format-not-supported',
  5: 'record-length-not-supported',
  6: 'file-too-big',
  10: 'invalid-record-count',
  11: 'invalid-byte-count',
  12: 'access-failure',
  13: 'duplicate-file',
  14: 'direction-refused',
  15: 'cipher-suite-not-supported',
  16: 'encrypted-not-allowed',
  17: 'unencrypted-not-allowed',
  18: 'compression-not-allowed',
  19: 'signed-not-allowed',
  20: 'unsigned-not-allowed',
  21: 'invalid-signature',
  22: 'decryption-failed',
  23: 'decompression-failed',
  99: 'unspecified',
} as const satisfies Record<number, string>;

/** NERP: why a file could not be delivered or processed. */
export const NERP_REASONS = {
  3: 'user-code-not-known',
  4: 'invalid-password',
  9: 'session-unspecified',
  11: 'invalid-file-name',
  12: 'invalid-destination',
  13: 'invalid-origin',
  14: 'format-not-supported',
  15: 'record-length-not-supported',
  16: 'file-too-big',
  20: 'invalid-record-count',
  21: 'invalid-byte-count',
  22: 'access-failure',
  23: 'duplicate-file',
  24: 'direction-refused',
  25: 'cipher-suite-not-supported',
  26: 'encrypted-not-allowed',
  27: 'unencrypted-not-allowed',
  28: 'compression-not-allowed',
  29: 'signed-not-allowed',
  30: 'unsigned-not-allowed',
  31: 'invalid-signature',
  32: 'decompression-failed',
  33: 'decryption-failed',
  34: 'processing-failed',
  35: 'not-delivered',
  36: 'not-acknowledged',
  50: 'stopped-by-operator',
  90: 'size-incompatible',
  99: 'unspecified',
} as const satisfies Record<number, string>;

const lookup = (table: Readonly<Record<number, string>>, code: number): string => table[code] ?? 'unknown';

export const sessionReasonKey = (code: number): string => lookup(SESSION_REASONS, code);
export const fileReasonKey = (code: number): string => lookup(FILE_REASONS, code);
export const nerpReasonKey = (code: number): string => lookup(NERP_REASONS, code);

/** Reason of the NERP that an intermediate node or a later processing step derives from an SFNA or EFNA reason. */
export function nerpReasonFromFileReason(reason: number): number {
  if (reason >= 1 && reason <= 6) return reason + 10;
  if (reason >= 10 && reason <= 20) return reason + 10;
  // The numbers of decryption and decompression are swapped between EFNA and NERP.
  if (reason === 21) return 31;
  if (reason === 22) return 33;
  if (reason === 23) return 32;
  return 99;
}
