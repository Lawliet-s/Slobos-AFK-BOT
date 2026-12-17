# Slobos AFK Bot v2.6.0 — Perbaikan `keepAliveError` & Super Hemat

## Perbaikan Utama di v2.6.0
1. **Drop Paket Langsung di `deserializer._transform`**: Paket berat/modded dibuang langsung dengan `cb()` sebelum parsing, tanpa membuat objek dummy, tanpa `buffer: undefined`, dan tanpa memicu 4 event per paket. Guard `onceCb` juga mencegah error callback ganda.
2. **Clamp `chunk_batch_received` ke `1` chunk/tick**: Di v2.5.0, karena `map_chunk` dibuang dalam 0 ms, Mineflayer bisa mengirim `chunksPerTick` yang sangat besar (atau `NaN` saat batch kosong, bug Mineflayer #4171) sehingga membanjiri jalur chunk atau mengganggu koneksi. Kini selalu dibalas `{ chunksPerTick: 1 }`.
3. **TCP KeepAlive & `setNoDelay`**: Mengaktifkan `socket.setKeepAlive(true, 15000)` dan `setNoDelay(true)` agar NAT/proxy antara Railway dan MCServerHost (`mcsh.gg`) tidak diam-diam memutus koneksi idle.
4. **Timeout KeepAlive 90 detik & Pembersihan Timer Aman**: `keepalive-timeout-ms` default dinaikkan ke `90000` (bisa diubah di `settings.json`) untuk menahan lag singkat server modded, serta bot lama kini dipanggil `end()` sebelum `removeAllListeners()` agar timer `keepalive.js` lama selalu dibersihkan.
5. **Tidak Memodifikasi `node_modules`**: Menghapus patch regex `protodef` agar tidak berisiko merusak kode internal parser saat menerima paket modded; seluruh penyaringan paket dilakukan aman di runtime `index.js`.
6. **Diagnostik KeepAlive & Timestamp**: Log kini menampilkan jam (`UTC`), status `KeepAlive #1 OK`, serta ringkasan lengkap saat disconnect (`alive`, `kaRaw`, `kaEvt`, `kaTx`, `pingRx`, `sockAge`, `playAge`, `topDrop`).
7. **Flag RAM Lebih Ringkas**: Menambahkan `--max-semi-space-size=2 --optimize-for-size` di `package.json`. Opsional: tambahkan environment variable `MALLOC_ARENA_MAX=2` di Railway Variables untuk membantu menurunkan RSS Linux lebih jauh.

## Cara Memasang
1. Ekstrak seluruh isi ZIP ini ke root repository `Slobos-AFK-BOT` (timpa `index.js`, `package.json`, `settings.json`, dan folder `scripts/`).
2. Commit dan push ke GitHub untuk redeploy di Railway.
