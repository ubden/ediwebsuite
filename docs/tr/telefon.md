# Telefon ve tablet

WebEDI ana ekrana uygulama gibi eklenebilir. Kendi penceresinde açılır, bilgisayardaki programın aynısını aynı verilerle gösterir.
Uygulama mağazasından bir şey indirmek gerekmez.

- **Etiketi kamerayla okuyun**, rampada ya da rafın başında. Resimler cihazdan çıkmaz.
- **Android'de bir dosyayı WebEDI ile paylaşın**, örneğin bir e-postanın ekini. Dosya hemen açıklanır, siz almadıkça kaydedilmez.
- **Belgeler** telefonun kendi menüsünde açılır, oradan yazdırır ya da gönderirsiniz.

Cihazda yalnız programın kendisi durur, mesajlar ve ana veri durmaz. Bu yüzden WebEDI ile bağlantı gerekir: bağlantı yoksa uygulama bunu söyler,
bağlantı gelince kendiliğinden sürdürür.

## Start dosyasıyla, ofis ağında

1. Bilgisayarda: *Ayarlar > Ağ > Ofis ağından erişime izin ver*, sonra yeniden başlatın.
2. Bilgisayarda: sağ üstteki kişi menüsü > *Uygulama olarak kur*. QR kodunu telefonla okutun.
3. Telefon sertifika için uyarır, çünkü onu WebEDI kendisi üretti. Devam edin ve giriş yapın.
4. Telefonda: kişi menüsü > *Uygulama olarak kur*, oradaki adımları izleyin. Telefon önce sertifikayı tanır, sonra uygulamayı kurar.

| | Sertifika | Uygulama |
|---|---|---|
| **iPhone, iPad** | Safari'de indirin. *Ayarlar > Genel > VPN ve Aygıt Yönetimi*: profili yükleyin. Sonra *Ayarlar > Genel > Hakkında > Sertifika Güven Ayarları*: WebEDI satırını açın | Safari > *Paylaş* > *Ana Ekrana Ekle* |
| **Android** | İndirin, ayarlarda "CA sertifikası" diye arayın ve dosyayı yükleyin | Chrome önerir, ya da menü > *Uygulamayı yükle* |

- **Bu sertifikaya güvenmek sakıncalı değildir.** Yalnız bu bilgisayar için geçerlidir. Onu veren anahtar hemen ardından atıldı, yani onunla başka
  sertifika üretilemez.
- **Bilgisayara yönlendiricinizde sabit bir adres verin.** Adres değişirse WebEDI'ye yeni sertifika gerekir ve her telefonun onu yeniden tanıması
  gerekir. Değişmezse bu iki yılda bir olur.
- Telefonların zaten güvendiği bir firma sertifikanız varsa (*Ayarlar > Ağ > Sunucu sertifikası*) 4. adımda yalnız uygulama kalır.

## Docker ve kendi alan adınızla

`WEBEDI_URL=https://…` ve gerçek bir sertifika varsa ([Docker](docker.md#alan-adı-ve-https)) tanıtılacak bir şey yoktur: adresi açın, giriş yapın,
kişi menüsü > *Uygulama olarak kur*.

## Bilgisayarda

Chrome ve Edge de programı kurar: kişi menüsü > *Uygulama olarak kur*. Programın kendisini yine başlatmanız gerekir.

## Bir şey çalışmazsa

| | |
|---|---|
| Telefon adresi bulamıyor | Aynı Wi-Fi ağında mı? Misafir ağları çoğu zaman ayrıdır. Birden çok adres varsa QR kodlu pencerede sonrakini deneyin |
| Kamera açılmıyor ya da uygulama kurulamıyor | Sertifika henüz tanınmıyor. iPhone'da iki adım da gerekir |
| "WebEDI'ye ulaşılamıyor" | Bilgisayar kapalı ya da uykuda, ya da program çalışmıyor |

Chrome ile otomatik denendi. Gerçek iPhone ve Android telefonlarda henüz denenmedi, orada bir sorun görürseniz kayıt açın.
