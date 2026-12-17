/**
 * Mulai v2.6.0, perlindungan paket modded (Cobblemon / Fabric 1.21.1) ditangani
 * sepenuhnya di runtime lewat filter deserializer._transform di index.js,
 * sehingga tidak perlu lagi memodifikasi file internal di node_modules.
 */
console.log('[Patch] Runtime pre-parse packet filter aktif di index.js (node_modules tetap bersih).');
