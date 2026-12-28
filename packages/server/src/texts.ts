/** Error messages of the server in three languages. The browser only shows them. */
import { issueTexts, l } from '@webedi/core';
import type { L10n } from '@webedi/core';

const texts: Record<string, L10n> = Object.fromEntries(`
login=Kullanıcı adı ya da parola yanlış.|The user name or the password is wrong.|Benutzername oder Passwort ist falsch.
signed-out=Oturumunuz sona erdi. Yeniden giriş yapın.|Your session has ended. Sign in again.|Ihre Sitzung ist beendet. Melden Sie sich erneut an.
slow-down=Çok fazla deneme yapıldı. {seconds} saniye sonra yeniden deneyin.|Too many attempts. Try again in {seconds} seconds.|Zu viele Versuche. Versuchen Sie es in {seconds} Sekunden erneut.
no-right=Bu işlem için yetkiniz yok.|You do not have the right to do this.|Dafür fehlt Ihnen die Berechtigung.
origin=İstek başka bir siteden geldiği için reddedildi.|The request came from another site and was refused.|Die Anfrage kam von einer anderen Seite und wurde abgelehnt.
set-up-done=Kurulum zaten yapılmış.|The setup is already done.|Die Einrichtung ist bereits abgeschlossen.
not-found=Kayıt bulunamadı.|The record was not found.|Der Datensatz wurde nicht gefunden.
invalid=Bazı alanlar düzeltilmeli.|Some fields need a correction.|Einige Felder müssen korrigiert werden.
bad-request=İstek anlaşılamadı: {detail}|The request was not understood: {detail}|Die Anfrage war nicht verständlich: {detail}
exists=Bu kayıt zaten var.|This record already exists.|Dieser Datensatz ist bereits vorhanden.
in-use=Bu kayıt başka yerlerde kullanılıyor, silinemez.|This record is used elsewhere and cannot be deleted.|Dieser Datensatz wird an anderer Stelle verwendet und kann nicht gelöscht werden.
last-admin=En az bir etkin yönetici kalmalı.|At least one active administrator must remain.|Mindestens ein aktiver Administrator muss bleiben.
too-large=Dosya çok büyük. En çok {max} MB.|The file is too large. The limit is {max} MB.|Die Datei ist zu groß. Höchstens {max} MB.
wrong-network="{value}" bir IP adresi ya da ağ değil. Örnek: 192.168.1.0/24|"{value}" is not an IP address or network. Example: 192.168.1.0/24|"{value}" ist keine IP-Adresse und kein Netz. Beispiel: 192.168.1.0/24
no-file=Dosya seçilmedi.|No file was chosen.|Es wurde keine Datei gewählt.
database-away=Veritabanına şu anda ulaşılamıyor. Birazdan yeniden deneyin.|The database cannot be reached at the moment. Try again shortly.|Die Datenbank ist zurzeit nicht erreichbar. Versuchen Sie es gleich noch einmal.
setup-code=Kod yanlış. Doğrusu sunucunun günlüğünde yazar.|The code is wrong. The log of the server shows the right one.|Der Code ist falsch. Der richtige steht im Protokoll des Servers.
internal=Beklenmeyen bir hata oluştu. Ayrıntı sunucu günlüğünde.|An unexpected error happened. The server log has the details.|Ein unerwarteter Fehler ist aufgetreten. Einzelheiten stehen im Serverprotokoll.
no-company=Önce Ayarlar bölümünde firma bilgilerini girin.|Enter your company data in the settings first.|Tragen Sie zuerst Ihre Firmendaten in den Einstellungen ein.
range-empty="{name}" numara aralığı bitti. Ayarlar bölümünde yeni aralık verin.|The number range "{name}" is used up. Set a new range in the settings.|Der Nummernkreis "{name}" ist verbraucht. Legen Sie in den Einstellungen einen neuen Bereich fest.
not-draft=Bu belge gönderildi, artık değiştirilemez.|This document was sent and can no longer be changed.|Dieser Beleg wurde gesendet und kann nicht mehr geändert werden.
has-errors=Göndermeden önce {count} hatayı düzeltin.|Correct {count} errors before you send it.|Beheben Sie vor dem Senden {count} Fehler.
no-connection=Bu ortak için gönderim bağlantısı seçilmedi.|No connection for sending is chosen for this partner.|Für diesen Partner ist keine Verbindung zum Senden gewählt.
connection-off="{name}" bağlantısı kapalı.|The connection "{name}" is switched off.|Die Verbindung "{name}" ist ausgeschaltet.
no-format=Bu ortak için mesaj biçimi seçilmedi.|No message format is chosen for this partner.|Für diesen Partner ist kein Nachrichtenformat gewählt.
nothing-chosen=Hiçbir satır seçilmedi.|No line was chosen.|Es wurde keine Position gewählt.
printer=Yazıcıya ulaşılamadı ({host}:{port}): {detail}|The printer {host}:{port} could not be reached: {detail}|Der Drucker {host}:{port} ist nicht erreichbar: {detail}
backup-password=Yedek parolası yanlış.|The password of the backup is wrong.|Das Passwort der Sicherung ist falsch.
backup-file=Bu dosya bir WebEDI yedeği değil.|This file is not a WebEDI backup.|Diese Datei ist keine WebEDI-Sicherung.
key-missing=Ana anahtar okunamadı. Program başka bir Windows hesabıyla açılmış olabilir.|The master key cannot be read. The program may run under another Windows account.|Der Hauptschlüssel ist nicht lesbar. Möglicherweise läuft das Programm unter einem anderen Windows-Konto.
backup-newer=Yedek daha yeni bir sürümden ({version}). Önce programı güncelleyin.|The backup is from a newer version ({version}). Update the program first.|Die Sicherung stammt aus einer neueren Version ({version}). Aktualisieren Sie zuerst das Programm.
nothing-inside=Bu dosyada bir iş mesajı bulunamadı.|No business message was found in this file.|In dieser Datei wurde keine Nachricht gefunden.
update-by-hand=Bu kopya kendini güncelleyemiyor. Programı start dosyasıyla başlatın ya da yeni sürümü elle kurun.|This copy cannot update itself. Start the program with the start file, or install the new version by hand.|Diese Kopie kann sich nicht selbst aktualisieren. Starten Sie das Programm mit der Startdatei oder installieren Sie die neue Version von Hand.
update-git=Bu klasör git ile yönetiliyor. "git pull" çalıştırıp programı yeniden başlatın.|This folder is managed with git. Run "git pull" and start the program again.|Dieser Ordner wird mit git verwaltet. Führen Sie "git pull" aus und starten Sie das Programm neu.
update-docker=Program bir konteynerde çalışıyor. Yeni sürüm sunucuda "docker compose pull" ve "docker compose up -d" ile kurulur.|The program runs in a container. The new version is installed on the server with "docker compose pull" and "docker compose up -d".|Das Programm läuft in einem Container. Die neue Version wird auf dem Server mit "docker compose pull" und "docker compose up -d" installiert.
update-running=Güncelleme zaten sürüyor.|An update is already under way.|Es läuft bereits ein Update.
update-none=Yeni sürüm yok. {version} güncel.|There is no newer version. {version} is up to date.|Es gibt keine neuere Version. {version} ist aktuell.
update-no-file={version} sürümünde kurulacak dosya ya da onun denetim toplamı yok. Birkaç dakika sonra yeniden deneyin.|Version {version} has no file to install, or no checksum for it. Try again in a few minutes.|Zu Version {version} gibt es keine Installationsdatei oder keine Prüfsumme. Versuchen Sie es in einigen Minuten erneut.
update-unreachable={host} adresinden yanıt alınamadı: {detail}|No answer from {host}: {detail}|Keine Antwort von {host}: {detail}
update-answer=Güncelleme sunucusunun yanıtı güvenli değil, kullanılmadı.|The answer of the update server is not safe and was not used.|Die Antwort des Update-Servers ist nicht sicher und wurde nicht verwendet.
update-damaged=İndirilen dosya eksik ya da değiştirilmiş (SHA-256 uyuşmuyor). Hiçbir şey değiştirilmedi.|The downloaded file is incomplete or was changed (SHA-256 differs). Nothing was changed.|Die geladene Datei ist unvollständig oder verändert (SHA-256 stimmt nicht). Es wurde nichts geändert.
update-node=Yeni sürüm Node.js {needed} istiyor, bu bilgisayarda {has} var. Önce Node.js'i güncelleyin.|The new version needs Node.js {needed}, this computer has {has}. Update Node.js first.|Die neue Version benötigt Node.js {needed}, dieser Computer hat {has}. Aktualisieren Sie zuerst Node.js.
update-failed=Güncelleme hazırlanamadı: {detail}. Hiçbir şey değiştirilmedi.|The update could not be prepared: {detail}. Nothing was changed.|Das Update konnte nicht vorbereitet werden: {detail}. Es wurde nichts geändert.
restart-by-hand=Program kendini yeniden başlatamıyor. Kapatıp yeniden açın.|The program cannot restart itself. Close it and start it again.|Das Programm kann sich nicht selbst neu starten. Beenden Sie es und starten Sie es erneut.`
  .trim().split('\n').map((row) => { const at = row.indexOf('='); return [row.slice(0, at), l(row.slice(at + 1))]; }));

export type Params = Record<string, string | number>;
export const fill = (t: L10n, params: Params = {}): L10n => {
  const one = (s: string): string => s.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? ''));
  return { tr: one(t.tr), en: one(t.en), de: one(t.de) };
};
export const errorText = (code: string, params?: Params): L10n => fill(texts[code] ?? issueTexts[code] ?? l(code), params);

/** An error the user can do something about. */
export class UserError extends Error {
  readonly code: string; readonly params: Params; readonly status: number;
  /** Per field, for forms. */
  readonly fields: Record<string, L10n> | undefined;
  /** Set when the text does not come from the table above. */
  text: L10n | undefined;
  constructor(code: string, params: Params = {}, status = 400, fields?: Record<string, L10n>) {
    super(errorText(code, params).en); this.code = code; this.params = params; this.status = status; this.fields = fields; this.text = undefined;
  }
}
export function textError(code: string, text: L10n, status = 422): UserError { const e = new UserError(code, {}, status); e.text = text; e.message = text.en; return e; }
