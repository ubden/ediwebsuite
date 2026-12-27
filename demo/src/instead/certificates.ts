/** Instead of packages/server/src/certificates.ts, which needs the cryptography of Node. */
import { notHere } from './not-here.ts';

export const listCertificates = (): [] => [];
export const generateOwnCertificate = (): never => { throw notHere(); };
export const importCertificate = generateOwnCertificate; export const renameCertificate = generateOwnCertificate; export const exportCertificate = generateOwnCertificate; export const deleteCertificate = generateOwnCertificate;
