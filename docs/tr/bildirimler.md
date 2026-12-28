# Stok, taşıma durumu, ödeme ve sipariş değişikliği

[English](../reports.md)

Ortaklar yalnız çağrı göndermez. Depo stoku bildirir, nakliyeci aracın nerede olduğunu bildirir, müşteri neyi ödediğini bildirir ya da siparişi değiştirir. WebEDI bu mesajları okur, alan alan açıklar ve işinize yarayan yerde gösterir.

| Mesaj | Kimden | VDA | Nerede görünür |
|---|---|---|---|
| INVRPT stok raporu | Müşteri, depo | 4990 | Parçanın çağrısında: *Bildirilen stok* |
| IFTSTA taşıma durumu | Nakliyeci | 4945 | Sevkiyatta ve sevkiyat listesinde: *Taşıma durumu* |
| REMADV ödeme bildirimi | Müşteri | 4988 | Faturada ve fatura listesinde: *Ödeme* |
| ORDCHG sipariş değişikliği | Müşteri | – | Mesajda, her satırın eski ve yeni değeriyle |
| ORDERS sipariş, ORDRSP yanıt | Müşteri, alt tedarikçi | – | Mesajda. Sipariş, sonraki değişikliklerin temelidir |

Ayar gerekmez. Dosya herhangi bir bağlantıdan gelir ya da sayfaya bırakılır. Gönderen henüz tanınmıyorsa *Bu mesajdan yeni ortak oluştur* seçin. Nakliyeci, durum bildiriminden tanınır. Tesisler ve parçalar siparişten alınır.

**Bu mesajlar kendiliğinden hiçbir şeyi değiştirmez.** Bildirilen stok planı değiştirmez, ödeme bildirimi muhasebe kaydı yapmaz, sipariş değişikliği çağrılara ve parçalara dokunmaz. Görürsünüz, siz karar verirsiniz.

## Nasıl eşleşir

- **Taşıma durumu:** sevkiyat numarası ya da irsaliye numarasıyla. Baştaki sıfırlar fark etmez. Nakliyeci müşteriyi yazmamışsa ve iki müşterinizde aynı numara varsa WebEDI tahmin yürütmez, mesaj sevkiyatsız kalır.
- **Ödeme:** sizin fatura numaranızla, müşterinin kestiği faturada müşterinin belge numarasıyla. Faturada ödenen tutar, iskonto, nedenleriyle kesintiler ve açık kalan tutar görünür. Yeniden gönderilen ödeme bildirimi öncekinin yerine geçer.
- **Stok:** müşterinin parça numarasıyla. Her deponun en yeni raporu geçerlidir.
- **Sipariş:** sipariş numarasıyla. Art arda gelen değişiklikler birlikte hesaplanır. Siparişin kendisi hiç gelmediyse yalnız yeni değerler görünür.

Hangi dosyanın önce geldiği önemli değildir. Sevkiyat gönderilmeden gelen durum, sonradan sevkiyatta görünür.

## Neye bakmanız gerekir

Şu durumlarda mesaj "Bakılmalı" olur: nakliyeci bir sorun bildirdi ve aynı dosyada ardından iyi bir haber gelmedi, müşteri kesinti yaptı, ödemenin toplamları tutmuyor, sipariş değişti ya da iptal edildi. Okunamayan miktar ya da tutar hatadır: hiçbir zaman 0 sayılmaz, CONTRL mesajı reddeder.

## Nakliyecinin durum kodları

BM listesindeki (9011) kodlar, varsa nedeniyle birlikte kendi dilinizde gösterilir. Birçok nakliyeci kendi listesini kullanır. Böyle bir kod, nakliyecinin metniyle birlikte olduğu gibi gösterilir. WebEDI onu yorumlamaz, bu yüzden ne sorun ne de teslimat sayılır.

## Sınırlar

- **Gerçek ortak dosyalarıyla denenmedi.** [`samples/edifact`](../../samples/edifact) klasöründeki örnekler, birkaç firmanın herkese açık kılavuzuna göre uyduruldu.
- **VDA 4945 ve 4990 önerilerinin kendisi elimizde değildi.** Yapı BM dizinlerine göredir. VDA 4945'in durum listesi doğrulanamadı.
- **WebEDI bu mesajları yazmaz.** Ortak isterse CONTRL ile yanıt verir.
- Ödeme bildirimi müşterinin ne bildirdiğini söyler. Paranın hesaba geçtiğini göstermez.
- Bu sürümden önce gelmiş dosyalar, mesajın menüsündeki *Yeniden işle* seçildikten sonra eşleşir.
- Eski mesajlar otomatik siliniyorsa (*Ayarlar*), bildirdikleri de onlarla birlikte silinir.
