# Docker ve PostgreSQL

**Programı kullanmak için bu sayfaya ihtiyacınız yok.** Bir ofis için `start.bat` ya da `start.sh` ile `data` klasöründeki veritabanı dosyası yeter.
Bu sayfa, sunucusu olan ve programı orada çalıştırmak isteyenler içindir. Program da sayfalar da aynıdır.

| | Start dosyası | Docker |
|---|---|---|
| Kime göre | Tek bilgisayar, istenirse ofis ağı | Hep açık duran bir sunucu |
| Veritabanı | SQLite, `data` içinde bir dosya | PostgreSQL ya da SQLite |
| HTTPS | Programın ürettiği sertifika | Gerçek sertifika, kendiliğinden alınır |
| Güncelleme | *Hakkında* sayfasındaki düğme | İki komut |

## PostgreSQL ile başlatma

Compose ile birlikte [Docker](https://docs.docker.com/engine/install/) gerekir. Dosyalar [arşivin](https://github.com/ubden/ediwebsuite/releases/latest)
`docker` klasöründedir.

```sh
cd docker
cp .env.example .env          # sonra POSTGRES_PASSWORD satırına bir parola yazın
docker compose up -d
docker compose logs web       # ilk kullanıcı için kodu gösterir
```

`http://localhost:4170` adresini açın, kurulumda kodu girin. Kod olmasaydı adresi ilk bulan kişi ilk yöneticiyi oluşturabilirdi.
Kod yalnız ilk kullanıcı oluşana kadar sorulur.

## Alan adı ve HTTPS

Bu haliyle programı yalnız sunucunun kendisi açabilir. İş arkadaşlarınız ve [telefonlar](telefon.md) için `.env` dosyasına şunları yazıp
`docker compose up -d` komutunu yeniden çalıştırın:

```sh
COMPOSE_PROFILES=https
WEBEDI_URL=https://edi.example.com
```

Ad bu sunucuya gitmeli, 80 ve 443 kapıları boş olmalıdır. Sertifikayı [Caddy](https://caddyserver.com) alır ve yeniler.

- **İnternetten erişim yoksa** `WEBEDI_HTTPS_OPTIONS=--internal-certs` satırını da ekleyin. Caddy kendi sertifikasını üretir, her cihazın onu bir kez
  tanıması gerekir. Bunun dosyasını `docker compose cp https:/data/caddy/pki/authorities/local/root.crt .` verir.
- **nginx gibi bir web sunucunuz zaten varsa** `COMPOSE_PROFILES` satırını yazmayın, yalnız `WEBEDI_URL` yazın ve her şeyi `127.0.0.1:4170` adresine
  aktarın. `Host` olduğu gibi kalmalı, `X-Forwarded-For` ve `X-Forwarded-Proto` da gönderilmelidir.
- Program yalnız `WEBEDI_URL` içindeki adlara yanıt verir. Birden çok ad virgülle ayrılır (yalnız kendi web sunucunuzla).
- Adresi açabilen herkes giriş sayfasını görür. Programı yalnız firmanız kullanacaksa kendi ağınızda ya da VPN arkasında tutun.

## Ortağınız size bağlanacaksa

AS2 ve OFTP2 *Ayarlar > Ağ* altında açılır. Kapılara kimin ulaşacağına `.env` dosyasında siz karar verirsiniz:

```sh
WEBEDI_AS2=0.0.0.0:4180
WEBEDI_OFTP2=0.0.0.0:6619
```

Programın ayarlarındaki kapı numaralarını 4180 ve 6619 olarak bırakın. **Docker, açılan kapıları `ufw` kurallarına bakmadan açar.** Bu yüzden
arayanları sunucunun önündeki güvenlik duvarında sınırlayın.

## Yedek

*Ayarlar > Yedek* PostgreSQL ile de aynı çalışır ve her şeyi içerir. Yedek iki veritabanına da uyar: start dosyasıyla kullandığınız kurulumdan
sunucuya, sunucudan geriye onunla geçersiniz. Yeni kurulumda kurulum adımlarını geçin ve dosyayı geri yükleyin.

`data` biriminde dosyalar, anahtarlar ve veritabanının her günkü kopyaları, `database` biriminde PostgreSQL durur. **İkisi birbirinden
ayrılmaz.** `data` içindeki `master.key` dosyası olmadan kayıtlı parolalar ve özel anahtarlar okunamaz. `docker compose down -v` ikisini de siler.

## Güncelleme

Önce yedek alın, sonra:

```sh
docker compose pull
docker compose up -d
```

Program veritabanını kendisi uyarlar, öncesinde `data` biriminde `backups/before-update-…` adıyla bir kopya yazar. Start dosyasındaki gibi
kendiliğinden eski sürüme dönmez. Eski sürüm, yenisinin değiştirdiği veritabanını açmaz: geri dönmek için `WEBEDI_VERSION` satırına eski numarayı
yazın, boş birimlerle başlatın ve yedeği geri yükleyin.

`compose.yaml` içinde `postgres:` yanındaki numarayı değiştirmeyin. PostgreSQL başka bir ana sürümün dosyalarını okuyamaz.

## PostgreSQL olmadan

Çoğu firma için SQLite ile tek kapsayıcı yeter:

```sh
docker run -d --name webedi --restart unless-stopped -p 127.0.0.1:4170:4170 -v webedi:/data ghcr.io/ubden/ediwebsuite
docker logs webedi
```

## Docker olmadan PostgreSQL

`start.bat` ya da `start.sh` ile başlattığınız program da PostgreSQL kullanabilir, 15 ya da daha yeni sürüm gerekir. Veritabanı boş ve UTF8 olmalı,
kullanıcının şema oluşturma yetkisi bulunmalıdır. Başlatmadan önce şunları yazın:

```powershell
$env:WEBEDI_DATABASE = 'postgres://webedi@db.example.com/webedi?sslmode=verify-full'
$env:PGPASSWORD = '…'
.\start.bat
```

`data` klasöründe zaten bir veritabanı dosyası varsa içindekiler ilk açılışta aktarılır. Dosyanın kendisi `data/backups/before-postgres-…` adıyla saklanır.

- Veritabanı yakında, en iyisi aynı ağda olsun. Program çok sayıda küçük soru sorar.
- Bir veritabanını tek program kullanır. İkincisi açılmaz ve bunu günlüğe yazar.
- Veritabanına ulaşılamayınca sayfalar bunu söyler, mesaj alınmaz ve gönderilmez. Veritabanı dönünce her şey kaldığı yerden sürer.

## Kapsayıcının ayarları

| Değişken | Anlamı |
|---|---|
| `WEBEDI_URL` | Programın yanıt verdiği adresler |
| `WEBEDI_DATABASE` | `postgres://kullanıcı@sunucu/veritabanı`. Boşsa `/data` içinde SQLite |
| `PGPASSWORD` | Veritabanının parolası |
| `WEBEDI_SETUP_CODE` | İlk kullanıcı için kendi kodunuz. Boşsa her açılışta günlüğe yenisi yazılır |
| `TZ` | Saat dilimi, örneğin `Europe/Istanbul` |

Program yönetici yetkisi olmadan çalışır ve yalnız `/data` içine yazar, kapsayıcının kalanı salt okunur olabilir.
İmajı kendiniz yapmak için deponun bir kopyasında `docker compose build` çalıştırın.
