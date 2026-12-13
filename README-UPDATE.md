# Panduan Update Slobos AFK Bot (Fabric 1.21.1 Ultra-Light)

## Cara Memasang di Repository / Railway
1. Ekstrak file ZIP ini ke folder root repository `Slobos-AFK-BOT` milik Anda (timpa file `index.js`, `package.json`, dan `settings.json`, serta biarkan folder `scripts/` ikut tersalin).
2. Pastikan `settings.json` sesuai dengan username bot dan alamat server Anda (`ambabarr.mcsh.gg`, port `25565`, versi `1.21.1`, auth `offline`).
3. Commit dan push ke GitHub agar Railway melakukan rebuild (`npm install` akan otomatis menjalankan `scripts/patch-modded-protocol.js`).

## Perubahan Utama
- **Hemat RAM & CPU (< 200 MB)**: Mematikan 23 plugin internal Mineflayer yang tidak dipakai untuk AFK, mematikan loop physics 20Hz (`physicsEnabled: false`), menggunakan `viewDistance: 'tiny'` (valid 1.21.1), dan membatasi V8 heap ke 180 MB (`--max-old-space-size=180`).
- **Toleransi Paket Modded (Cobblemon)**: Script `postinstall` otomatis menambal error `array size is abnormally large` (`protodef`) dan `Invalid tag > 20` (`prismarine-nbt`) agar paket non-vanilla tidak memutus koneksi `keep_alive`.
- **Anti Double-Reconnect**: Menambahkan guard + exponential backoff (5s -> 10s -> 20s -> 30s) agar bot tidak menumpuk koneksi.
- **Diagnostik Kick & Paket**: Menampilkan pesan `kicked` asli dari server Fabric/Cobblemon dan nama paket terakhir di log Railway maupun dashboard `/`.

## Catatan Jika Masih Terputus
Cek log Railway untuk baris `[Bot] Kicked` atau `[Bot] Server Disconnect Packet`. Jika server menolak di fase *Configuration* karena *Fabric Registry Sync* mewajibkan mod Cobblemon di sisi client, maka server tidak mengizinkan client vanilla/Mineflayer tanpa modifikasi di sisi server (alternatif paling ringan di server adalah Carpet Mod `/player <nama> spawn`).
