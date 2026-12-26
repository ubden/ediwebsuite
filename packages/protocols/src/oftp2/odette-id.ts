/**
 * Odette ID (RFC 5024 section 5.4): `O` + ICD(4) + organisation(14) + subaddress(6), 25 characters on the wire.
 * Only trailing spaces are removed. Spaces between organisation and subaddress are part of the ID.
 */

export interface OdetteIdParts {
  /** International Code Designator, four digits, for example 0013 (VDA) or 0177 (Odette). */
  icd: string;
  /** Organisation code, up to 14 characters. */
  organisation: string;
  /** Computer subaddress, up to 6 characters, often empty. */
  subaddress?: string;
}

export interface OdetteIdIssue {
  field: 'icd' | 'organisation' | 'subaddress';
  /** Stable code for the user interface. */
  code: 'required' | 'four-digits' | 'too-long' | 'invalid-character' | 'leading-space';
}

export class OdetteIdError extends Error {
  readonly issues: OdetteIdIssue[];
  constructor(issues: OdetteIdIssue[]) {
    super(`Invalid Odette ID: ${issues.map((i) => `${i.field} ${i.code}`).join(', ')}`);
    this.name = 'OdetteIdError';
    this.issues = issues;
  }
}

export const trimTrailingSpaces = (s: string): string => s.replace(/ +$/, '');

/** The character set of X(n) fields: digits, upper case letters, `/ - . & ( )` and space. */
export const IDENTIFIER_PATTERN = /^[0-9A-Z/\-.&() ]*$/;

export function checkOdetteId(parts: OdetteIdParts): OdetteIdIssue[] {
  const issues: OdetteIdIssue[] = [];
  if (!/^[0-9]{4}$/.test(parts.icd)) issues.push({ field: 'icd', code: parts.icd === '' ? 'required' : 'four-digits' });
  const text = (field: 'organisation' | 'subaddress', value: string, max: number, required: boolean): void => {
    const v = trimTrailingSpaces(value);
    if (v === '') {
      if (required) issues.push({ field, code: 'required' });
      return;
    }
    if (v.length > max) issues.push({ field, code: 'too-long' });
    if (v.startsWith(' ')) issues.push({ field, code: 'leading-space' });
    if (!IDENTIFIER_PATTERN.test(v)) issues.push({ field, code: 'invalid-character' });
  };
  text('organisation', parts.organisation, 14, true);
  text('subaddress', parts.subaddress ?? '', 6, false);
  return issues;
}

/** Builds the ID from three separate inputs. Throws OdetteIdError. The result has no trailing spaces. */
export function buildOdetteId(parts: OdetteIdParts): string {
  const issues = checkOdetteId(parts);
  if (issues.length) throw new OdetteIdError(issues);
  const organisation = trimTrailingSpaces(parts.organisation).padEnd(14, ' ');
  return trimTrailingSpaces(`O${parts.icd}${organisation}${trimTrailingSpaces(parts.subaddress ?? '')}`);
}

/**
 * Splits an ID into its parts. Returns null when it does not follow the Odette structure: RFC 5024 allows other
 * bilateral codes, which are then used as they are.
 */
export function parseOdetteId(id: string): Required<OdetteIdParts> | null {
  const v = trimTrailingSpaces(id);
  if (v.length > 25 || !IDENTIFIER_PATTERN.test(v)) return null;
  const m = /^O([0-9]{4})(.{1,14})(.*)$/.exec(v);
  if (!m) return null;
  const parts = { icd: m[1]!, organisation: trimTrailingSpaces(m[2]!), subaddress: m[3]! };
  return checkOdetteId(parts).length ? null : parts;
}
