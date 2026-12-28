/** How the program gets on a phone, a tablet or this computer as an app. */
import { qrCode } from '@webedi/label';
import { Download, SquarePlus } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useApi, useAppState, useRole } from '../api.ts';
import { t } from '../i18n.ts';
import { install, isApple, isHandheld, useDevice } from '../pwa.ts';
import { Button, buttonClass, copy, Dialog, Load, Notice } from '../ui/kit.tsx';

interface Devices { urls: string[]; certificate: boolean }
const Part = ({ title, children }: { title: string; children: ReactNode }) => <section className="border-t border-line pt-4 not-first:mt-4 first:border-0 first:pt-0"><h3 className="mb-2 text-[1.08rem] font-semibold">{title}</h3>{children}</section>;
const Steps = ({ list }: { list: ReactNode[] }) => <ol className="list-decimal space-y-1.5 pl-5 marker:text-muted">{list.map((x, i) => <li key={i}>{x}</li>)}</ol>;

/** A phone photographs it from the screen, so it is black on white in the dark theme too. */
function Qr({ text }: { text: string }) {
  const rows = qrCode(text); const size = rows.length + 8;
  return <svg viewBox={`0 0 ${size} ${size}`} className="size-44 shrink-0 rounded-lg bg-white" role="img" aria-label={text} shapeRendering="crispEdges"><path fill="#000" d={rows.flatMap((r, y) => [...r].map((c, x) => (c === '1' ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('')} /></svg>;
}

function Certificate() {
  return (
    <Part title={t('1. Bu adresi telefona tanıtın|1. Let the phone trust this address|1. Dem Telefon diese Adresse bekannt machen')}>
      <p className="mb-3">{t('WebEDI ofis ağında kendi sertifikasını kullanır. Telefon onu tanıyana kadar uyarı gösterir ve uygulama kurmaz.|In the office network WebEDI uses a certificate of its own. Until the phone knows it, the phone shows a warning and installs no app.|Im Büronetz nutzt WebEDI ein eigenes Zertifikat. Solange das Telefon es nicht kennt, warnt es und installiert keine App.')}</p>
      <Steps list={[
        <a key="get" className={buttonClass('primary', true)} href="/api/devices/certificate"><Download className="size-4" />{t('Sertifikayı indir|Download the certificate|Zertifikat laden')}</a>,
        ...(isApple ? [
          t('Ayarlar > Genel > VPN ve Aygıt Yönetimi: indirilen WebEDI profilini yükleyin.|Settings > General > VPN & Device Management: install the WebEDI profile.|Einstellungen > Allgemein > VPN und Geräteverwaltung: das WebEDI-Profil installieren.'),
          t('Ayarlar > Genel > Hakkında > Sertifika Güven Ayarları: WebEDI satırını açın.|Settings > General > About > Certificate Trust Settings: switch WebEDI on.|Einstellungen > Allgemein > Info > Zertifikatsvertrauenseinstellungen: WebEDI einschalten.'),
        ] : [t('Telefonun ayarlarında "CA sertifikası" diye arayın ve indirilen webedi.crt dosyasını yükleyin.|Search the settings of the phone for "CA certificate" and install the file webedi.crt.|In den Einstellungen des Telefons nach „CA-Zertifikat“ suchen und die Datei webedi.crt installieren.')]),
        <button key="again" type="button" className="font-medium text-brand-text underline underline-offset-2" onClick={() => location.reload()}>{t('Bu sayfayı yenileyin|Reload this page|Diese Seite neu laden')}</button>,
      ]} />
      <p className="mt-3 text-[0.93rem] text-muted">{t('Bu yalnız buradaki WebEDI için geçerlidir. Sertifikayı veren anahtar saklanmaz, başka bir adres için kullanılamaz.|This only covers the WebEDI here. The key that issued the certificate is not kept, so it cannot be used for any other address.|Das gilt nur für dieses WebEDI. Der Schlüssel des Ausstellers wird nicht aufbewahrt und kann für keine andere Adresse dienen.')}</p>
    </Part>
  );
}

function ThisDevice({ certificate }: { certificate: boolean }) {
  const { app, offer, refused } = useDevice();
  if (app) return <Notice tone="ok">{t('WebEDI bu cihazda uygulama olarak açık.|WebEDI runs as an app on this device.|WebEDI läuft auf diesem Gerät als App.')}</Notice>;
  if (offer) return <Part title={t('Bu cihaz|This device|Dieses Gerät')}><p className="mb-3">{t('Kendi penceresinde açılır ve ana ekranda ya da başlat menüsünde durur.|It opens in a window of its own and has a place on the home screen or in the start menu.|Es öffnet sich in einem eigenen Fenster und liegt auf dem Startbildschirm oder im Startmenü.')}</p><Button look="primary" icon={SquarePlus} onClick={() => void install()}>{t('Bu cihaza kur|Install on this device|Auf diesem Gerät installieren')}</Button></Part>;
  if (!isHandheld) return null;
  const trust = refused && certificate; const title = 'Ana ekrana ekleyin|Add it to the home screen|Zum Startbildschirm hinzufügen';
  return (
    <>
      {trust && <Certificate />}
      <Part title={trust ? `2. ${t(title)}` : t(title)}>
        {isApple ? <Steps list={[t("Safari'de Paylaş düğmesine dokunun.|Tap the Share button in Safari.|In Safari auf die Teilen-Taste tippen."), t('"Ana Ekrana Ekle" satırını seçin.|Choose "Add to Home Screen".|„Zum Home-Bildschirm“ wählen.'), t('"Ekle" düğmesine dokunun.|Tap "Add".|Auf „Hinzufügen“ tippen.')]} />
          : <p>{t('Tarayıcının menüsünden "Uygulamayı yükle" ya da "Ana ekrana ekle" satırını seçin.|Choose "Install app" or "Add to home screen" in the menu of the browser.|Im Menü des Browsers „App installieren“ oder „Zum Startbildschirm hinzufügen“ wählen.')}</p>}
      </Part>
    </>
  );
}

function OtherDevices({ urls, certificate }: Devices) {
  const { hosted } = useAppState().data ?? {}; const { admin } = useRole(); const [at, setAt] = useState(0); const url = urls[at];
  return (
    <Part title={t('Telefon ve tablet|Phone and tablet|Telefon und Tablet')}>
      {url ? (
        <div className="flex flex-wrap items-center gap-5">
          <Qr text={url} />
          <div className="min-w-0 flex-1 basis-56">
            <Steps list={[t('Telefonun kamerasıyla okutup adresi açın.|Read it with the camera of the phone and open the address.|Mit der Telefonkamera scannen und die Adresse öffnen.'), t('Giriş yapın.|Sign in.|Anmelden.'), t('Kişi menüsünden "Uygulama olarak kur" satırını seçin.|Choose "Install as an app" in the user menu.|Im Benutzermenü „Als App installieren“ wählen.')]} />
            <p className="mt-3"><button type="button" className="code font-semibold break-all text-brand-text hover:underline" title={t('Kopyala|Copy|Kopieren')} onClick={() => copy(url)}>{url}</button></p>
            {urls.length > 1 && <p className="mt-1 text-[0.93rem] text-muted">{t('Telefon bu adresi açamazsa:|If the phone cannot open this address:|Falls das Telefon diese Adresse nicht öffnet:')} <button type="button" className="font-medium text-brand-text underline underline-offset-2" onClick={() => setAt((at + 1) % urls.length)}>{t('sonraki adres|next address|nächste Adresse')}</button></p>}
          </div>
          {certificate && <p className="text-[0.93rem] text-muted">{t('Telefon ilk açılışta sertifika uyarısı gösterir, çünkü WebEDI ofis ağında kendi sertifikasını kullanır. Devam edin, kalan adımlar telefonda yazar.|The phone warns about the certificate at first, because WebEDI uses its own one in the office network. Continue, the phone shows the remaining steps.|Das Telefon warnt zuerst vor dem Zertifikat, weil WebEDI im Büronetz ein eigenes nutzt. Fahren Sie fort, die weiteren Schritte stehen dann auf dem Telefon.')}</p>}
        </div>
      ) : hosted ? <p>{t('Telefonlar programı yalnız HTTPS ile kurar. Sunucuda docker/.env dosyasına WEBEDI_URL için bir https adresi yazın.|Phones only install the program over HTTPS. Set WEBEDI_URL in the file docker/.env on the server to an https address.|Telefone installieren das Programm nur über HTTPS. Tragen Sie auf dem Server in der Datei docker/.env bei WEBEDI_URL eine https-Adresse ein.')}</p>
        : <p>{t('Telefonlar programa ofis ağından ulaşır, o da şu anda kapalı.|Phones reach the program through the office network, which is off at the moment.|Telefone erreichen das Programm über das Büronetz, das zurzeit ausgeschaltet ist.')} {admin ? <Link className="font-medium text-brand-text underline underline-offset-2" to="/settings/network">{t('Ağ ayarlarını aç|Open the network settings|Netzwerkeinstellungen öffnen')}</Link> : t('Yöneticiniz ayarlardan açabilir.|Your administrator can switch it on in the settings.|Ihr Administrator kann es in den Einstellungen einschalten.')}</p>}
    </Part>
  );
}

export function InstallDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const query = useApi<Devices>(open && '/api/devices');
  return (
    <Dialog open={open} onClose={onClose} title={t('Uygulama olarak kur|Install as an app|Als App installieren')} hint={t('Aynı program, aynı veriler. Cihazda yalnız programın kendisi durur.|The same program with the same data. Only the program itself is kept on the device.|Dasselbe Programm mit denselben Daten. Auf dem Gerät liegt nur das Programm selbst.')}>
      <Load query={query}>{(d) => <div><ThisDevice certificate={d.certificate} />{!isHandheld && <OtherDevices {...d} />}</div>}</Load>
    </Dialog>
  );
}
