# Demo videosu / Demo video

90 saniye, 1920×1080, 30 fps. Gerçek site (tightgas.vercel.app) üzerinde, Monad testnet’te gerçek işlemlerle kaydedildi. Son 10 saniye siteye giden QR kod.

## Seslendirme metni

| Zaman | Ekranda | Seslendirme |
| --- | --- | --- |
| 0:00 | Ana sayfa | Monad’da bir işlem, kullandığı gazı değil, gaz limitinin tamamını öder. |
| 0:05 | Gaz özeti: 513 işlem, %43,2 | Ana ağda beş yüz on üç işleme baktık. Ödenen gazın yüzde kırk üçü hiç kullanılmamış. |
| 0:10 | 1,5× | Çünkü cüzdanlar, işlem takılmasın diye limiti genelde ihtiyacın bir buçuk katı koyuyor. |
| 0:19 | Paket ve kartlar | Tek bir işlemde yarım MON’dan fazlası boşa gitmiş. |
| 0:23 | Neden şişiriyorlar, TightGas | Gaz yetmezse işlem düşer, ücret yine kesilir. TightGas tam da bunu çözüyor: gaz ücretine kasko. |
| 0:36 | Aynı işlem, iki limit | Aynı mint, iki limit. Solda normal cüzdan, sağda TightGas. |
| 0:43 | Rehber 1: normal | Önce normal gönderiyoruz. Elli beş bin gaz hiç kullanılmadı, ama parası yine kesildi. |
| 0:50 | Rehber 2: kaskolu | Şimdi kaskolu: limit sıkı, üstüne küçük bir prim. Aynı mint, yüzde on daha ucuz. |
| 0:58 | Rehber 3: iade | Peki gaz yetmezse? Gazı bilerek yarıya indiriyoruz. Mint yarıda kalıyor, ama ödediğinin yüzde doksan dördü aynı işlemde geri geliyor. |
| 1:07 | Sonuç ekranı | Yüzde on daha ucuz. Yüzde doksan dört geri. |
| 1:13 | Fişler basılıyor | Her işlemin fişi zincirden okunuyor. Kontratlar şu an Monad testnet’te canlı. |
| 1:21 | QR kod | Telefonunla okut, hemen dene. |

Ses: ElevenLabs, “Kadir Kayışcı” sesi, `eleven_multilingual_v2`, Türkçe.

## Yeniden üretmek

Gerekenler: Google Chrome, Node 22+, Python 3 (numpy, Pillow), ffmpeg, Swift (macOS). `W` bir çalışma klasörü; çıktılar repoya girmez.

```bash
set -a; source .env; set +a
node video/fund.mjs $W/burner.key 0.5          # kayıt için tek kullanımlık testnet cüzdanı
node video/record.mjs $W/rec3 $W/burner.key    # siteyi kaydeder: kareler ve olay zamanları
swift video/qr.swift "https://tightgas.vercel.app" $W/qr-code.png
node video/render.mjs $W $W/qr-code.png        # rozet, kapanış kartı ve QR katmanları
python3 video/sfx.py $W/sfx                    # ses efektleri
# seslendirme: $W/vo/vo01.mp3 … vo12.mp3 (yukarıdaki satırlar, sırayla)
python3 video/build.py $W timeline             # kesim listesi ve ses zamanlaması
python3 video/build.py $W render               # $W/out/tightgas-demo.mp4
```

`build.py`, `record.mjs`’in yazdığı olay zamanlarına göre keser; yeni bir kayıttan sonra kesimler kendiliğinden kayar. Seslendirme metni değişirse süreleri `build.py timeline` ile kontrol et.
