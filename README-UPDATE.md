# Slobos AFK Bot v2.5.0 — Super Hemat Mode (Fabric 1.21.1 Cobblemon)

## Optimasi RAM & CPU Ekstrem di v2.5.0
1. **Pre-Parse Packet Allowlist (Zero-Chunk & Zero-Entity)**:
   - Di fase `play`, bot membaca 1–2 byte VarInt Packet ID **sebelum** `protodef` mem-parsing paketnya.
   - Hanya 17 paket kontrol esensial (`keep_alive`, `login`, `position`, `respawn`, `update_health`, `ping`, `kick_disconnect`, `chunk_batch_finished`, dll.) yang diproses.
   - Seluruh paket berat (`map_chunk`, `update_light`, `declare_recipes`, `advancements`, `spawn_entity`, `entity_metadata`, `entity_move`, `particles`, `sound`, `inventory`) langsung dibuang sebelum menyentuh RAM atau CPU.
2. **Tanpa Physics Loop & Polling**:
   - `physicsEnabled: false` mematikan simulasi physics 20 tick/detik.
   - Koordinat `/health` diperbarui pasif saat paket `position` masuk (tanpa `setInterval` tambahan).
   - 27 plugin internal Mineflayer yang tidak terpakai dimatikan.
3. **Batas Heap V8 Ketat (`--max-old-space-size=128`)**:
   - Memaksa GC Node.js lebih agresif sehingga pemakaian RAM Railway stabil di kisaran **~55–95 MB RSS** dan CPU idle **< 1%**.

## Cara Memasang
1. Ekstrak seluruh isi ZIP ini ke root repository `Slobos-AFK-BOT` (timpa `index.js`, `package.json`, `settings.json`, dan folder `scripts/`).
2. Commit dan push ke GitHub untuk redeploy di Railway.
