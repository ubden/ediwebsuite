import type { RefKind } from '@webedi/core';
import { useApi } from '../api.ts';
import type { CertificateInfo, Connection, Packaging, Part, Partner, Plant, Stored } from '../types.ts';

export interface RefOption { id: number; label: string; hint?: string }
const paths: Partial<Record<RefKind, string>> = {
  partner: '/api/master/partners', plant: '/api/master/plants', connection: '/api/master/connections', packaging: '/api/master/packagings', part: '/api/master/parts', 'own-certificate': '/api/certificates', 'partner-certificate': '/api/certificates', 'trusted-certificate': '/api/certificates',
};
export function useRefs(kind: RefKind | undefined): RefOption[] | undefined {
  const { data } = useApi<unknown[]>(kind && paths[kind]);
  if (!data) return undefined;
  const rows = <T,>(): Stored<T>[] => data as Stored<T>[];
  switch (kind) {
    case 'partner': return rows<Partner>().map((r) => ({ id: r.id, label: r.data.name }));
    case 'plant': return rows<Plant>().map((r) => ({ id: r.id, label: `${r.data.code} ${r.data.name}` }));
    case 'connection': return rows<Connection>().map((r) => ({ id: r.id, label: r.data.name, hint: r.data.kind.toUpperCase() }));
    case 'packaging': return rows<Packaging>().map((r) => ({ id: r.id, label: `${r.data.customerCode} – ${r.data.name}` }));
    case 'part': return rows<Part>().map((r) => ({ id: r.id, label: r.data.customerPart }));
    case 'own-certificate': return (data as CertificateInfo[]).filter((c) => c.kind === 'own').map((c) => ({ id: c.id, label: c.name, hint: c.validTo.slice(0, 10) }));
    case 'partner-certificate': return (data as CertificateInfo[]).filter((c) => c.kind === 'partner').map((c) => ({ id: c.id, label: c.name, hint: c.validTo.slice(0, 10) }));
    // To recognise a server, an authority is as good as the certificate itself.
    case 'trusted-certificate': return (data as CertificateInfo[]).filter((c) => c.kind !== 'own').map((c) => ({ id: c.id, label: c.name, hint: c.validTo.slice(0, 10) }));
    default: return [];
  }
}
