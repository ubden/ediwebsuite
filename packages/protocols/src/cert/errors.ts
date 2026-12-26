/** Codes: see the table in the README. `detail` is English and meant for logs and for support. */
export class CertError extends Error {
  readonly code: string;
  readonly detail: string;
  constructor(code: string, detail: string) {
    super(detail);
    this.name = 'CertError';
    this.code = code;
    this.detail = detail;
  }
}
