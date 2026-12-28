<img src="docs/images/tr/banner.webp" alt="WebEDI Suite: otomotiv tedarikçileri için, kendi bilgisayarınızda EDI. Powered by Ubden®" width="100%">

# WebEDI Suite: otomotiv tedarikçileri için Top #1 yerel EDI

[![Canlı demo](https://img.shields.io/badge/canl%C4%B1_demo-a%C3%A7-e07a00)](https://ubden.github.io/ediwebsuite/?lang=tr)
[![Sürüm](https://img.shields.io/github/v/release/ubden/ediwebsuite?label=s%C3%BCr%C3%BCm&color=1f4b87)](https://github.com/ubden/ediwebsuite/releases/latest)
[![Denetim](https://github.com/ubden/ediwebsuite/actions/workflows/check.yml/badge.svg)](https://github.com/ubden/ediwebsuite/actions/workflows/check.yml)
[![Apache-2.0](https://img.shields.io/badge/lisans-Apache--2.0-1f4b87)](LICENSE)
[![Powered by Ubden®](https://img.shields.io/badge/powered%20by-Ubden%C2%AE-17325c)](https://www.ubden.com)

[English](README.md) · Arayüz Türkçe, İngilizce ve Almanca

WebEDI Suite müşterinizin çağrılarını (VDA, EDIFACT ve ANSI X12) okur, bir önceki sürümle karşılaştırır, sevkiyatı hazırlar, etiket basar.
Sevk bildirimini ve faturayı OFTP2, AS2, SFTP, FTPS, e-posta, webhook ya da düz bir klasörle gönderir.
Bulut hesabı ve veritabanı sunucusu gerekmez. Verileriniz bilgisayarınızda kalır.

**[Tarayıcınızda deneyin](https://ubden.github.io/ediwebsuite/?lang=tr)**, kurulum gerekmez. Demo, programı uydurma firmalarla sekmenin içinde
çalıştırır: yazdıklarınız sekmeden dışarı çıkmaz, sayfa yenilenince baştan başlar. Bağlantılar taklittir. Yedekleme, güncelleme ve
sertifikalar yalnızca kurulu programda çalışır.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/tr/today-dark.webp">
  <img src="docs/images/tr/today.webp" alt="Bugün sayfası: yüklenmesi gerekenler, önümüzdeki günler ve yeni çağrılar" width="100%">
</picture>

## Kurulum

| | Windows | Linux ve macOS |
|---|---|---|
| **1. İndirin** | [Son sürümden](https://github.com/ubden/ediwebsuite/releases/latest) `webedi-suite-….zip` | [Son sürümden](https://github.com/ubden/ediwebsuite/releases/latest) `webedi-suite-….tar.gz` |
| **2. Açın** | Dosyaya sağ tıklayın > *Özellikler* > *Engellemeyi kaldır*, sonra *Tümünü ayıkla*, örneğin `C:\WebEDI` içine | `tar -xzf webedi-suite-*.tar.gz` |
| **3. Başlatın** | `start.bat` dosyasına çift tıklayın | Yeni klasörde `./start.sh` |

Tarayıcıda `http://localhost:4170` açılır. Yöneticiyi oluşturun, firma bilgilerinizi girin, hepsi bu.

- **Node.js** 24.15 ya da yenisi gerekir. Yoksa başlatma betiği onu bu klasörün içine indirmeyi önerir. Sisteme hiçbir şey kurulmaz.
- **İlk açılış** paketleri registry.npmjs.org adresinden alır ve bir dakika kadar sürer. Sonrasında internet bağlantısı gerekmez.
- **Önce göz atmak isterseniz** kurulumda demo firmasını seçin. Demo dışarıya hiçbir şey göndermez. `samples` klasöründe sayfaya
  bırakıp deneyebileceğiniz kurgusal dosyalar var.

Git ile: `git clone https://github.com/ubden/ediwebsuite.git`, sonra aynı şekilde başlatın.

## Güncelleme

Program günde bir kez GitHub'a yeni sürüm olup olmadığını sorar ve varsa menüde gösterir. Yönetici **Hakkında > Güncelle** ile kurar:

1. Veritabanı `data/backups` klasörüne kopyalanır.
2. Yeni sürüm indirilir, SHA-256 denetim toplamı GitHub'ın bildirdiğiyle karşılaştırılır.
3. Program yeni sürümle yeniden başlar. **Yeni sürüm açılmazsa eskisi, veritabanıyla birlikte kendiliğinden geri gelir.**

Günlük denetim *Ayarlar > Genel* altından kapatılabilir. Git ile alınan klasör `git pull` ile güncellenir.
Ayrıntı: [İşletme](docs/tr/isletme.md#güncelleme).

## Telefonda

WebEDI'yi telefonun ya da tabletin ana ekranına koyun: etiketi kamerayla okuyun, çağrılara ve mesajlara bakın, e-postadaki dosyayı paylaşın (Android).
Ofis ağını açın, sonra kişi menüsü > *Uygulama olarak kur* QR kodunu ve bütün adımları gösterir. Ayrıntı: [Telefon ve tablet](docs/tr/telefon.md).

<table>
<tr>
<td width="33%"><img src="docs/images/tr/phone-today.webp" alt="Telefonda Bugün sayfası"></td>
<td width="33%"><img src="docs/images/tr/phone-messages.webp" alt="Telefonda kart görünümünde mesajlar"></td>
<td width="33%"><img src="docs/images/tr/phone-scan.webp" alt="Telefon kamerasıyla etiket okuma"></td>
</tr>
</table>

## İsterseniz sunucuda

Yukarıdaki kurulum için bunların hiçbiri gerekmez. Sunucunuz varsa aynı program orada **Docker ve PostgreSQL** ile, kendi alan adınız ve HTTPS ile de çalışır.
Verilerinizi birinden ötekine yedekle taşırsınız. Bütün adımlar [Docker ve PostgreSQL](docs/tr/docker.md) sayfasında.

```sh
cd docker && cp .env.example .env    # içine bir parola yazın
docker compose up -d
```

## Neler yapar

### Her dosyayı açıklar

Herhangi bir dosyayı sayfaya bırakın, önceden kurulum gerekmez. Her kayıt ve alan açıklanır, hatalar yeri ve nedeniyle gösterilir.

<img src="docs/images/tr/lines.webp" alt="Satır satır bir VDA 4905 dosyası, bir kaydı açık" width="100%">

### Çağrıyı sevkiyata çevirir

<table>
<tr>
<td width="50%"><img src="docs/images/tr/call-off.webp" alt="İstenen kümülatif ile gönderilen miktar"></td>
<td width="50%"><img src="docs/images/tr/shipment.webp" alt="Paletleri, kutuları, sevk bildirimi ve belgeleriyle bir sevkiyat"></td>
</tr>
<tr>
<td>Tarihler, kesinlik bölgeleri, kümülatif, yoldaki mal ve önceki çağrıya göre fark.</td>
<td>Parça kaydından paketleme önerisi, göndermeden önce denetim, irsaliye ve taşıma belgesi PDF.</td>
</tr>
</table>

### Etiketi basar ve okur

GTL (VDA 4994), VDA 4902, Odette OTL ve OTL3. PDF ya da ZPL dosyası olarak ya da 9100 kapısından doğrudan yazıcıya. Kamera, resim veya
USB okuyucuyla geri okur. Etiket, sevk bildirimi ve irsaliye aynı paketleme verisinden çıktığı için hep birbirini tutar.

<img src="docs/images/tr/labels.webp" alt="Bir sevkiyatın etiketleri ve VDA 4902 etiketinin önizlemesi" width="100%">

### Ortakların bildirimlerini yerinde gösterir

Bildirim; sevkiyatı, faturayı, parçayı ya da siparişi numarasından bulur, hangisinin önce geldiği fark etmez. Yalnız orada gösterilir, kendiliğinden
hiçbir şeyi değiştirmez. Nasıl çalıştığı [Stok, taşıma durumu, ödeme ve sipariş değişikliği](docs/tr/bildirimler.md) belgesinde.

<table>
<tr>
<td width="50%"><img src="docs/images/tr/transport.webp" alt="Nakliyecinin bildirimleriyle bir sevkiyat: teslim alındı, araç arızası yüzünden gecikti, yolda"></td>
<td width="50%"><img src="docs/images/tr/payment.webp" alt="Ödemesiyle bir fatura: iskonto, kesinti, ödenen ve açık tutar"></td>
</tr>
<tr>
<td><b>Taşıma durumu (IFTSTA):</b> araç nerede, neden gecikti, ne zaman bekleniyor.</td>
<td><b>Ödeme bildirimi (REMADV):</b> faturada iskonto, nedeniyle kesintiler, ödenen ve açık tutar.</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/tr/order-change.webp" alt="Eski değerleri üstü çizili, yenileri yanında bir sipariş değişikliği"></td>
<td width="50%"><img src="docs/images/tr/stock.webp" alt="Müşterinin bildirdiği parça stoku, çağrının altında"></td>
</tr>
<tr>
<td><b>Sipariş değişikliği (ORDCHG):</b> her satırın eski ve yeni değeri, eklenen ve silinen satırlar.</td>
<td><b>Stok raporu (INVRPT):</b> müşteride ya da depoda kalan miktar, parçanın çağrısının yanında.</td>
</tr>
</table>

### ANSI X12 de konuşur

830 ve 862 çağrıları diğerleri gibi okunur, onay sınırları ve kümülatifleriyle. 856 sevk bildirimi ve 810 faturası aynı sevkiyattan çıkar, 997 alındı
bildirimi isterseniz kendiliğinden gönderilir. Ayrıntı [ANSI X12](docs/tr/x12.md) belgesinde.

<img src="docs/images/tr/x12.webp" alt="Kesin miktarları, üretim ve malzeme onayıyla bir X12 830 çağrısı" width="100%">

### Ve kalanı

| Konu | Kapsam |
|---|---|
| **Ortaklar** | Hazır ayarlı sihirbaz ya da ortağın ilk dosyası: çağrı, sipariş veya nakliyecinin durum bildirimi. Kimlikler, tesisler, parçalar ve kutular dosyada olduğu kadarıyla alınır. Canlıya geçmeden neyin eksik olduğu listelenir |
| **Bağlantılar** | OFTP2, AS2, SFTP, FTPS, e-posta, webhook, klasör. Test her adımı (ad, kapı, TLS, giriş, dosya) düz dille gösterir |
| **Fatura** | Sevkiyattan INVOIC ya da X12 810, müşterinin kestiği alacakla (VDA 4908) karşılaştırma |
| **Entegrasyon** | REST API, imzalı webhook, CSV ve Excel aktarımı (sütun eşlemesi hatırlanır) |
| **İşletme** | Üç yetkili kullanıcılar, denetim kaydı, şifreli yedek, HTTPS ile ofis ağı |

```mermaid
flowchart TB
  C([Müşteri]) -- "VDA 4905, DELFOR, X12 830" --> R[Oku ve denetle]
  R <-- "REST, webhook, CSV" --> E[(ERP'niz)]
  R --> A[Çağrılar] --> S[Sevkiyat]
  S --> L[Etiketler, irsaliye]
  S --> D["Sevk bildirimi: VDA 4913, DESADV, X12 856"]
  S --> I["Fatura: INVOIC, X12 810"]
  D & I --> Q([Müşteri])
```

### Biçimler

| Biçim | Okur | Yazar |
|---|---|---|
| VDA 4913 sevk bildirimi | evet | evet |
| VDA 4905 çağrı, 4915 kısa dönem çağrı | evet | yalnız motor |
| VDA 4916 sıralı çağrı, 4906 fatura, 4908 alacak bildirimi | evet | hayır |
| DELFOR D.96A, D.97A, D.04A (VDA 4984) | evet | yalnız motor |
| DELJIT D.96A, D.97A, D.04A, D.18A (VDA 4985, 4986) | evet | hayır |
| DESADV D.96A, D.97A, D.07A, D.20B (VDA 4987) | evet | D.96A, D.07A, D.20B |
| INVOIC D.96A, D.97A, D.01B, D.07A (VDA 4938) | evet | D.96A, D.07A |
| INVRPT D.96A, D.97A, D.01B, D.07A, D.13A (VDA 4990) | evet | hayır |
| IFTSTA D.96A, D.97A, D.01B, D.07A, D.16A (VDA 4945) | evet | hayır |
| REMADV D.96A, D.97A, D.01B, D.04A (VDA 4988) | evet | hayır |
| ORDERS, ORDCHG, ORDRSP, RECADV, APERAK D.96A, CONTRL | evet | CONTRL |
| ANSI X12 004010: 830 ve 862 çağrı, 824 | evet | hayır |
| ANSI X12 004010: 856 sevk bildirimi, 810 fatura, 997 | evet | evet |

"Yalnız motor": `packages/core` yazabilir, arayüzde ekranı yoktur. Ayrıntı: [stok, taşıma, ödeme ve sipariş değişikliği](docs/tr/bildirimler.md), [ANSI X12](docs/tr/x12.md).

## Canlıya geçmeden önce bilin

- **Hiçbir şey sertifikalı değildir.** Hazır ayarlar ve etiketler herkese açık belgelere göre yapıldı. Etiketin ya da
  mesajın doğru olduğuna müşteriniz karar verir. Örnek gönderin, onay alın.
- **Gerçek müşteri bağlantısı, gerçek etiket yazıcısı ve el terminaliyle denenmedi.** Barkodlar resimden geri okundu.
  AS2 ve OFTP2 tek bilgisayarda ücretsiz mendelson programlarıyla denendi, ayrıntı [bağlantılar](docs/tr/baglantilar.md) belgesinde.
- **ANSI X12 gerçek bir müşteri dosyasıyla denenmedi.** İlk 856 dosyanızı müşterinin kılavuzuyla karşılaştırın, bkz. [ANSI X12](docs/tr/x12.md).
- **INVRPT, IFTSTA, REMADV ve ORDCHG de gerçek ortak dosyalarıyla denenmedi.** VDA 4945 ve 4990 belgeleri elimizde değildi, bkz. [sınırlar](docs/tr/bildirimler.md#sınırlar).
- **Elle yalnız Windows'ta denendi.** Linux ve macOS aynı kodu kullanır. Orada bir sorun görürseniz kayıt açın.
- **Telefon uygulaması Chrome ile otomatik denendi,** gerçek iPhone ve Android telefonlarda henüz denenmedi. Docker imajı her değişiklikte GitHub'da denenir.
- **Etiket yerleşimleri** Odette LL08 v2.3 ve OTL v1.4 belgelerinden alındı, VDA 4994 v2.0'dan değil. VDA 4902 için resmî
  bir küçük kutu yerleşimi bulunamadı. Taşıma belgesinin (VDA 4939) yerleşimi bize aittir.
- BMW lojistik, Mercedes-Benz, eski PSA, TOFAŞ, Oyak Renault ve Ford Otosan için **herkese açık bağlantı bilgisi
  bulunamadı.** Genel hazır ayarı ve müşterinizin verdiği bilgileri kullanın.
- **EDI faturası e-Fatura yerine, irsaliye PDF'i e-İrsaliye yerine geçmez.**
- Kapsamda olmayanlar: AS4, X.400, sıralı sevkiyat (JIS), SAP IDoc, Logo/Netsis bağlayıcısı, görsel eşleme editörü.

Diğer sınırlar [etiket](packages/label/README.md) ve [protokol](packages/protocols/README.md) paketlerinde (İngilizce).

## Belgeler

- [Bağlantılar](docs/tr/baglantilar.md): OFTP2, AS2 ve diğerleri, kapılar, sertifikalar
- [Stok, taşıma durumu, ödeme ve sipariş değişikliği](docs/tr/bildirimler.md): ortakların bildirimleri nasıl eşleşir
- [ANSI X12](docs/tr/x12.md): ortağı kurmak, çağrının okunması, sınırlar
- [İşletme](docs/tr/isletme.md): ofis ağı, otomatik başlatma, yedek, güncelleme, başka bilgisayara taşıma
- [Telefon ve tablet](docs/tr/telefon.md): ana ekranda uygulama, sertifika
- [Docker ve PostgreSQL](docs/tr/docker.md): sunucuda, isteğe bağlı
- [REST API ve webhook](docs/api.md) (İngilizce)
- [Değişiklikler](CHANGELOG.md), [katkı](CONTRIBUTING.md) (İngilizce), [kaynaklı araştırma notları](docs/research/)

## Lisans ve kullanım koşulları

WebEDI Suite, [Apache License 2.0](LICENSE) ile özgür yazılımdır: ticari işlerde de kullanabilir, değiştirebilir ve dağıtabilirsiniz. Garanti
verilmez. [Kullanım koşullarını](docs/tr/kullanim-kosullari.md) okuyun: size düşenleri ve bilgisayarınızdan hangi verinin çıktığını anlatır.

Kullanılan paketler ve lisansları: [THIRD-PARTY.md](THIRD-PARTY.md). VDA, Odette ve UN/CEFACT belgeleri yayıncılarına aittir ve projede
yer almaz. Firma adları yalnızca hazır ayarın hangi açık rehbere göre yapıldığını söylemek için geçer.

Bundan önceki program olan LogiTech VDA Suite [sürüm 1](https://github.com/ubden/ediwebsuite/tree/v1) olarak durur.

## Powered by Ubden®

2012'den beri yazılım, BT danışmanlığı ve siber güvenlik.

**[www.ubden.com](https://www.ubden.com)** · [support@ubden.com](mailto:support@ubden.com) · [Sorun bildirin](https://github.com/ubden/ediwebsuite/issues)
