# İşletme

## Klasörler

| Klasör | İçeriği |
|---|---|
| `data` | Size ait her şey: veritabanı, dosyalar, anahtarlar, günlükler, yedekler. Başka yer için ortam değişkeni `WEBEDI_DATA` |
| `node_modules`, `packages/web/dist`, `.runtime` | Silinebilir, başlatma betiği yeniden oluşturur |
| `.update` | Son güncellemeden önceki sürüm. Yenisi çalışıyorsa silinebilir |

`WEBEDI_PORT` kapıyı değiştirir. `start.bat --no-browser` tarayıcıyı açmadan başlatır, `--prepare` yalnız kurar.
`WEBEDI_DATABASE` dosya yerine PostgreSQL kullandırır, bakınız [Docker ve PostgreSQL](docker.md#docker-olmadan-postgresql).

## Ofis ağı

*Ayarlar > Ağ > Ofis ağından erişime izin ver*, ardından yeniden başlatın. Diğerleri `https://<bilgisayar>:4171` adresini açar.

- Sertifika bu bilgisayarda üretildiği için tarayıcı bir kez uyarır. Bunu istemiyorsanız *Bağlantılar > Sertifikalar* altında
  firmanızın sertifikasını içe aktarın ve *Ayarlar > Ağ* bölümünde sunucu sertifikası olarak seçin.
- Telefonlar sertifikayı tanıyıp programı uygulama olarak kurabilir, bakınız [Telefon ve tablet](telefon.md).
- Yalnız özel ağ adresleri (10.x, 172.16-31.x, 192.168.x) girebilir. Bilgisayarın internete açık bir adresi olsa bile internetten
  gelen bağlantı koparılır. VPN gibi başka ağları "Ayrıntılı ayarlar" altına ekleyin.
- Herkese ayrı kullanıcı verin. İzleyici yalnız bakar, kullanıcı günlük işi yapar, yönetici ayarları değiştirir.

## Otomatik başlatma

**Windows**, oturum açınca. PowerShell'de çalıştırın, klasörü kendinize göre değiştirin:

```powershell
$dir = 'C:\WebEDI'
Register-ScheduledTask -TaskName 'WebEDI Suite' -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME) `
  -Action (New-ScheduledTaskAction -Execute "$dir\start.bat" -Argument '--no-browser' -WorkingDirectory $dir)
```

Hep aynı Windows hesabını kullanın. Parolaları ve özel anahtarları koruyan ana anahtar bu hesaba bağlıdır.

**Linux**, systemd hizmeti olarak (`/etc/systemd/system/webedi.service`). Önce bir kez `./start.sh --prepare` çalıştırın:

```ini
[Service]
User=webedi
WorkingDirectory=/opt/webedi
ExecStart=/opt/webedi/start.sh --no-browser
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

Linux ve macOS'ta ana anahtar yalnız sahibinin okuyabildiği bir dosyadır (`data/master.key`). Hesabı ve diski koruyun.

## Yedek

*Ayarlar > Yedek* her şeyi, sertifika ve parolalar dahil, sizin seçtiğiniz bir parolayla şifrelenmiş tek dosyaya yazar. Bu
parola olmadan dosyayı kimse açamaz, siz de açamazsınız. Dosyayı bu bilgisayarın dışında saklayın.

Program ayrıca her gün veritabanının bir kopyasını `data/backups` klasörüne yazar ve yedi kopya saklar. Bunlar yanlış bir işlemden
sonra işe yarar, disk bozulursa yaramaz.

**Geri yükleme** şimdiki verilerin yerine geçer. Şimdiki veriler silinmez, `data/before-restore-…` klasörüne alınır. Yedekten sonra
basılan etiket ve belgelerin numaralarını program artık bilmez: baskıdan önce *Ayarlar > Numaralar* bölümünden sıradaki numaraları
ilerletin, çünkü bir etiket numarası iki kez kullanılamaz.

## Güncelleme

*Hakkında > Güncelle* en yeni sürümü [GitHub](https://github.com/ubden/ediwebsuite/releases) üzerinden kurar. Bunu yalnız yönetici yapabilir. Program birkaç
saniye, kullanılan paketler değiştiyse bir iki dakika kapalı kalır. Bu sırada mesaj alınmaz ve gönderilmez.

- Her şeyden önce veritabanı `data/backups/before-update-…` olarak kopyalanır.
- Arşiv HTTPS ile gelmeli ve SHA-256 denetim toplamı GitHub'ın bildirdiğiyle aynı olmalıdır. Değilse hiçbir şey değişmez.
- Yalnız programın dosyaları değişir. `data`, `.runtime`, `.env` ve ana klasöre koyduğunuz kendi dosyalarınız kalır. `packages`, `docs`,
  `samples` ya da `scripts` içinde yaptığınız değişiklikler kalmaz, bir sonraki güncellemeye kadar `.update/previous` içinde durur.
- Yeni sürüm açılmazsa eskisi kendiliğinden geri gelir. Yeni sürüm veritabanını değiştirmişse kopya da geri konur, değişmiş olan
  `data/before-rollback-…` içinde saklanır. Nedeni `data/logs` içindeki günlükte yazar.
- Arada elektrik kesilirse bir sonraki açılış güncellemeyi tamamlar ya da geri alır.

**Düğme olmadan**, örneğin program start dosyası olmadan çalışıyorsa: programı kapatın, yeni sürümü klasörün üzerine açın, yeniden başlatın.
`git clone` ile alınan klasör `git pull` ile güncellenir. Veritabanı kendiliğinden uyarlanır. Elle eski sürüme dönmek için
`data/backups` içindeki kopya gerekir.

**İnternet erişimi yoksa** `WEBEDI_UPDATE_API` değişkenine kendi ağınızda, `/repos/ubden/ediwebsuite/releases/latest` için
`https://api.github.com` gibi yanıt veren bir adres yazın. Adres HTTPS kullanmalıdır.

## Program internete ne gönderir

Kendi kurduğunuz bağlantılar dışında, sizinle ya da mesajlarınızla ilgili hiçbir şey göndermez.

| Ne zaman | Nereye | Ne |
|---|---|---|
| Günde bir kez, *Ayarlar > Genel* altından kapatılabilir | api.github.com | En yeni sürüm sorusu. GitHub her site gibi IP adresini görür |
| Yönetici güncelleme yapınca | github.com | Yeni sürümün indirilmesi |
| İlk açılışta ve paketleri değişen güncellemelerde | registry.npmjs.org | Paketlerin indirilmesi |
| Yalnız Node.js yoksa ve siz onaylarsanız | nodejs.org | Node.js'in indirilmesi |

## Başka bilgisayara taşıma

Windows'ta `data` klasörünü kopyalamak yetmez, çünkü ana anahtar hesaba bağlıdır. Yedek alın, programı orada kurun, kurulumu geçin
ve yedeği geri yükleyin.

## Eski verileri silme

*Ayarlar > Genel > Mesajları sakla* eski mesajları belirlenen aydan sonra siler, 0 hiç silmez. Saklama süresini mali müşavirinize sorun.
