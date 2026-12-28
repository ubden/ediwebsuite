# Bağlantılar

*Bağlantılar > Yeni bağlantı* ya da ortak sihirbazının son adımı. Form yalnız gerekenleri sorar, diğerleri "Ayrıntılı ayarlar"
altındadır. **Test** her adımı gösterir: ad, kapı, TLS, giriş, klasör ya da oturum.

| Tür | Nerede kullanılır | Ortaktan gerekenler |
|---|---|---|
| OFTP2 | Avrupa'daki otomobil üreticileri | SSID, SFID, parola, sunucu ve kapı, sertifikalar |
| AS2 | Kuzey Amerika'daki üreticiler, perakende, SupplyOn | AS2 kimliği, adres, sertifika, imza, şifre ve alındı ayarları |
| SFTP, FTPS | Portallar, lojistik firmaları | Sunucu, kullanıcı, parola ya da anahtar, klasörler |
| E-posta | Küçük ortaklar | Adresler. IMAP kullanıcı ve parolayla, OAuth yok |
| Webhook | Kendi ERP'niz | [api.md](../api.md) |
| Klasör | ERP'niz ya da aktarımı yapan başka bir EDI programı | İki klasör |

**Ortağınıza verilecek bilgiler:** bağlantı sayfasında karşı tarafın bilmesi gereken her şey tek sayfada durur, kopyalanır ya
da yazdırılır. Eksik olan da orada yazar.

## Sertifikalar

*Bağlantılar > Sertifikalar*. Kendiniz oluşturun (RSA, kendinden imzalı), bir kurum için istek dosyası üretin ya da PFX, P12,
PEM, DER, P7B içe aktarın. Ortağın sertifikası size gönderdiği dosyadan alınır. Sertifika değişiminde eskisini ve yenisini
birlikte seçin.

- Bir sunucuya güvenmek için onun kendi sertifikasını ya da onu veren kurumun (CA) sertifikasını seçebilirsiniz. Sizi OFTP2 ile
  istemci sertifikasıyla arayan ortağın sertifikası ise seçilenin tam aynısı olmalıdır.
- Tanınmayan sertifika hiçbir zaman sessizce kabul edilmez. Test onu parmak iziyle gösterir, telefonla karşılaştırıp kabul edersiniz.
- Çoğu üretici OFTP2 için Odette listesindeki bir kurumdan sertifika ister. Kendinden imzalı olan en çok ilk deneme için yeter.
- İptal listeleri denetlenmez.
- Eski RC2 şifreli PFX dosyaları alınmaz, ileti nasıl dönüştürüleceğini söyler.

## Dışarıdan dosya almak

SFTP, FTPS, e-posta ve klasör dosyayı kendisi alır. AS2 ile, ortağın sizi aradığı OFTP2 için açık bir kapı gerekir:

1. *Ayarlar > Ağ*: "AS2 al" ya da "OFTP2 al" seçeneğini açın, dışarıdan görünen ad ya da IP'yi yazın, yeniden başlatın.
2. Kapıyı yönlendiricide bu bilgisayara yönlendirin ve güvenlik duvarında açın. Ortağın adresini biliyorsanız yalnız ona açın.
3. *Bağlantılar > Gelen kapılar* kapının açık olup olmadığını ve geri çevrilen arayanları nedeniyle gösterir.

| Kapı | Amacı | Başta |
|---|---|---|
| 4170 | Arayüz, yalnız bu bilgisayar | hep açık |
| 4171 | Ofis ağı için arayüz, HTTPS | kapalı |
| 4180 | AS2, yol `/as2` | kapalı |
| 6619 | TLS ile OFTP2 | kapalı |

Bu kapıların arayüzle ilgisi yoktur, oradan programa giriş yapılamaz.

## Dosyalar nasıl işlenir

- Ortağa EFPA, EERP ya da MDN gitmeden önce dosya diske yazılır.
- Yinelenen aktarım aynı baytları ve aynı kimlikleri kullanır, böylece ortak çift dosyayı tanır.
- Gönderim, araları açılarak yinelenir. Sonunda olmazsa mesaj *Bugün > Bakılması gerekenler* altında görünür.
- "Gönderildi, onay bekleniyor" durumu EERP ya da MDN ile "teslim edildi", CONTRL, APERAK, 997 ya da 824 ile "kabul edildi" olur.

## Başka bir ürünle denendi

26.12.2026'da bu programla mendelson opensource AS2 1.1b69 ve OFTP2 1.1b53 arasında, tek bilgisayarda, iki yönde dosya
gönderildi: imzalı, şifreli, sıkıştırılmış, alındı bildirimli, TLS ile, 1,5 MB'a kadar. Hiçbir otomobil üreticisiyle denenmedi.
Ortağınız mendelson kullanıyorsa:

- AS2: şifreliyorsanız her zaman imzalayın. İmzasız şifreli mesaj orada başına fazladan satırlar eklenmiş olarak kaydedilir.
- OFTP2: dosya biçimi olarak U kullanın. Dosya güvenliğiyle birlikte V, kayıt uzunluklarını dosyada bırakır. F'de satır sonu olmamalıdır.
- OFTP2: yarım kalan dosyayı sürdürmez. Program bunu anlar ve dosyayı yeni bir dosya olarak yeniden gönderir.

## Sınırlar

- OFTP2 şifre takımları 01-06. Yeni olan 07-10 yok.
- TLS olmadan OFTP seviye 4, RFC 2204'e göre yapıldı ve yalnız programın kendisiyle denendi. İstemci
  sertifikaları için de aynısı geçerlidir.
- Bir OFTP2 bağlantısı bir SSID demektir. Arkasındaki birden çok SFID ayrı bağlantılara dağıtılmaz.
- AS2: RSA ve ECDSA imza, SHA-1 - SHA-512, 3DES ve AES. AES-GCM okunur, yazılmaz. AS2 kaldığı yerden sürdürme ve çoklu ek yok.
