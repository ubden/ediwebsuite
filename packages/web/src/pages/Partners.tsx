import { Building2, Plus } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useApi, useRole } from '../api.ts';
import { collator, t } from '../i18n.ts';
import type { ConnectionState, Partner, Stored } from '../types.ts';
import { Badge, Card, cards, Empty, LinkButton, Load, Page, SearchBox } from '../ui/kit.tsx';
import { ConnectionBadge } from '../ui/status.tsx';
import { useFilters } from '../ui/useQueryState.ts';

export const formatName: Record<string, string> = { '4913': 'VDA 4913', 'desadv-96A': 'DESADV D.96A', 'desadv-07A': 'DESADV D.07A', 'desadv-20B': 'DESADV D.20B', 'x12-856': 'X12 856', 'x12-810': 'X12 810', 'invoic-96A': 'INVOIC D.96A', 'invoic-07A': 'INVOIC D.07A' };
export const roleNames: Record<string, string> = { customer: 'Müşteri|Customer|Kunde', carrier: 'Nakliyeci|Carrier|Spediteur', supplier: 'Alt tedarikçi|Sub-supplier|Unterlieferant' };

export function PartnersPage() {
  const query = useApi<Stored<Partner>[]>('/api/master/partners'); const lines = useApi<ConnectionState[]>('/api/connections').data; const go = useNavigate(); const { operator } = useRole(); const [get, set] = useFilters();
  const add = operator && <LinkButton to="/partners/new" look="primary" icon={Plus}>{t('Yeni ortak|New partner|Neuer Partner')}</LinkButton>; const q = get('q').toLocaleLowerCase('tr');
  return (
    <Page wide title={t('Ortaklar|Partners|Partner')} actions={add}>
      <Load query={query}>{(all) => all.length === 0 ? (
        <Card><Empty icon={Building2} title={t('İlk ortağınızı ekleyin|Add your first partner|Legen Sie Ihren ersten Partner an')} action={add}>{t('Bir ön ayarla ya da müşterinizin gönderdiği bir çağrı dosyasıyla başlayabilirsiniz.|Start with a preset or with a call-off file your customer has sent.|Beginnen Sie mit einer Vorlage oder einer Abrufdatei Ihres Kunden.')}</Empty></Card>
      ) : (<>
        <div className="mb-3"><SearchBox value={get('q')} onChange={(v) => set({ q: v })} /></div>
        <Card flush><table ref={cards} className="table cards rows-link"><thead><tr><th>{t('Ad|Name|Name')}</th><th>{t('Rol|Role|Rolle')}</th><th>{t('Numarası|Its number|Nummer')}</th><th>{t('Bizim numaramız|Our number there|Unsere Nummer dort')}</th><th>{t('Sevk bildirimi|Despatch advice|Lieferavis')}</th><th>{t('Fatura|Invoice|Rechnung')}</th><th>{t('Bağlantı|Connection|Verbindung')}</th></tr></thead>
          <tbody>{all.filter((p) => !q || [p.data.name, p.data.city, p.data.customerId, p.data.supplierNo, p.data.duns, ...(p.data.ediIds ?? [])].join(' ').toLocaleLowerCase('tr').includes(q)).sort((a, b) => collator().compare(a.data.name, b.data.name)).map((p) => {
            const c = lines?.find((x) => x.id === p.data.connectionId);
            return (
              <tr key={p.id} onClick={() => void go(`/partners/${p.id}`)}>
                <td><a href={`/partners/${p.id}`} onClick={(e) => e.preventDefault()} className="font-semibold">{p.data.name}</a><span className="ml-2 inline-flex gap-1.5">{p.data.test && <Badge tone="warn">{t('test|test|Test')}</Badge>}{p.data.active === false && <Badge>{t('kapalı|off|aus')}</Badge>}</span>{p.data.city && <div className="text-muted">{p.data.city} {p.data.country}</div>}</td>
                <td>{t(roleNames[p.data.role] ?? p.data.role)}</td><td className="code">{p.data.customerId}</td><td className="code">{p.data.supplierNo}</td><td>{formatName[p.data.asnFormat ?? ''] ?? '–'}</td><td>{formatName[p.data.invoiceFormat ?? ''] ?? '–'}</td>
                <td>{c ? <span className="inline-flex flex-wrap items-center gap-2">{c.name}<ConnectionBadge state={c.state} active={c.active} /></span> : <span className="text-muted">–</span>}</td>
              </tr>);
          })}</tbody></table></Card></>
      )}</Load>
    </Page>
  );
}
