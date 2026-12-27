/** The Buffer of Node for the browser. The package does not know the encoding of our tokens. */
import { Buffer } from 'buffer';

const plain = Buffer.prototype.toString;
Buffer.prototype.toString = function (this: Buffer, encoding?: BufferEncoding, start?: number, end?: number): string {
  return encoding === 'base64url' ? plain.call(this, 'base64', start, end).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') : plain.call(this, encoding, start, end);
};
export { Buffer };
