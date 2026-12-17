# Slobos AFK Bot v2.7.0 — Fix Permanen `keepAliveError`

## Akar Masalah (Dari Log v2.6.0)
- `06:35:57` Bot spawn (`112 MB RSS / 31 MB heap`).
- `06:37:56` Server baru mengirim `KeepAlive #1` (**119 detik** setelah spawn), dan bot langsung membalasnya (`kaRaw=1, kaEvt=1, kaTx=1, errs=0`).
- `06:39:26` Tepat 90 detik kemudian, bot **memutus dirinya sendiri** (`keepAliveError`) padahal server masih aktif mengirim paket terus-menerus (`sockAge=0s, playAge=0s, dropped=60208`).

## Perbaikan di v2.7.0
1. **Matikan timer `keepAliveError` palsu (`keepAlive: false`)**: Menonaktifkan timer bawaan `minecraft-protocol` yang hanya menunggu paket `keep_alive` dan salah memutus koneksi saat server mengirim `keep_alive` dengan jeda ~2 menit.
2. **Balas `keep_alive` langsung di `index.js`**: Setiap paket `keep_alive` di fase `configuration` maupun `play` langsung dibalas dengan `keepAliveId` yang sama, sehingga server tidak pernah menendang bot karena timeout.
3. **Watchdog `read-timeout` seperti client vanilla (`90s`)**: Bot hanya memutus & reconnect jika **benar-benar tidak ada data sama sekali** dari server selama 90 detik (`read-timeout-ms` di `settings.json`), atau jika server sendiri yang menutup koneksi/kick.
4. **Tetap Super Hemat RAM & CPU**: Mempertahankan filter zero-chunk/zero-entity (~108–112 MB RSS / 30 MB heap pada log Anda).
