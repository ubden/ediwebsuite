/** Shown instead of the whole program while its server does not answer. */
import { ServerOff } from 'lucide-react';
import { useEffect } from 'react';
import { ApiError } from '../api.ts';
import { t } from '../i18n.ts';
import { Button } from '../ui/kit.tsx';
import { LanguageRow } from './Login.tsx';

export const isAway = (e: unknown): e is ApiError => e instanceof ApiError && (e.status === 0 || (e.status >= 502 && e.status <= 504));
const here = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

export function Offline({ error, busy, retry }: { error: ApiError; busy: boolean; retry: () => void }) {
  useEffect(() => { const timer = setInterval(retry, 4000); addEventListener('online', retry); return () => { clearInterval(timer); removeEventListener('online', retry); }; }, [retry]);
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 p-4">
      <div className="w-full max-w-md rounded-xl border border-line bg-surface p-6 text-center shadow-card" role="alert">
        <ServerOff className="mx-auto mb-3 size-10 text-muted" />
        <h1 className="text-[1.4rem] leading-tight font-semibold">{error.code === 'database-away' ? t('Veritabanına ulaşılamıyor|The database cannot be reached|Die Datenbank ist nicht erreichbar') : t("WebEDI'ye ulaşılamıyor|WebEDI cannot be reached|WebEDI ist nicht erreichbar")}</h1>
        <p className="mt-2 text-muted">{error.code === 'database-away' ? t('Program çalışıyor ama veritabanı yanıt vermiyor.|The program is running, but the database does not answer.|Das Programm läuft, aber die Datenbank antwortet nicht.')
          : here ? t('Program bu bilgisayarda çalışmıyor. start.bat (Linux ve macOS: start.sh) dosyasıyla başlatın.|The program is not running on this computer. Start it with start.bat (Linux and macOS: start.sh).|Das Programm läuft auf diesem Computer nicht. Starten Sie es mit start.bat (Linux und macOS: start.sh).')
            : t('Firma ağında olduğunuzu ve programın çalıştığı bilgisayarın açık olduğunu denetleyin.|Check that you are in the network of your company and that the computer with the program is on.|Prüfen Sie, ob Sie im Netz Ihrer Firma sind und ob der Computer mit dem Programm läuft.')}</p>
        <p className="mt-2 mb-5 text-muted">{t('Bağlantı gelince bu sayfa kendiliğinden açılır.|This page opens by itself once the connection is back.|Diese Seite öffnet sich von selbst, sobald die Verbindung wieder da ist.')}</p>
        <Button busy={busy} onClick={retry}>{t('Yeniden dene|Try again|Erneut versuchen')}</Button>
      </div>
      <LanguageRow />
    </div>
  );
}
