/**
 * Patch idempotent & tanpa dependency tambahan untuk mencegah crash parser
 * protodef & prismarine-nbt saat menerima paket modded (Cobblemon / Fabric 1.21.1).
 * Dijalankan otomatis melalui `npm install` (hook postinstall).
 */
const fs = require('fs');
const path = require('path');

const MARKER = '/* SLOBOS_MODDED_PATCH */';

function patchFile(relPath, patchFn) {
  const fullPath = path.join(process.cwd(), relPath);
  if (!fs.existsSync(fullPath)) {
    console.log(`[Patch] Dilewati (file tidak ditemukan): ${relPath}`);
    return;
  }

  const original = fs.readFileSync(fullPath, 'utf8');
  if (original.includes(MARKER)) {
    console.log(`[Patch] Sudah terpasang: ${relPath}`);
    return;
  }

  const updated = patchFn(original);
  if (!updated || updated === original) {
    console.log(`[Patch] Pola target tidak cocok (aman dilewati): ${relPath}`);
    return;
  }

  fs.writeFileSync(fullPath, updated, 'utf8');
  console.log(`[Patch] Berhasil diterapkan: ${relPath}`);
}

// 1. Patch protodef compiler-structures.js (mencegah fatal throw "array size is abnormally large")
patchFile('node_modules/protodef/src/datatypes/compiler-structures.js', (src) => {
  const pattern = /throw new Error\(`array size is abnormally large, not reading: \$\{count\}`\)/g;
  if (pattern.test(src)) {
    return src.replace(
      pattern,
      `${MARKER} return { value: [], size: countSize }`
    );
  }
  const singleQuotePattern = /throw new Error\('array size is abnormally large, not reading: ' \+ count\)/g;
  if (singleQuotePattern.test(src)) {
    return src.replace(
      singleQuotePattern,
      `${MARKER} return { value: [], size: countSize }`
    );
  }
  return src;
});

// 2. Patch prismarine-nbt compiler-compound.js (mencegah fatal throw "Invalid tag: X > 20" pada NBT modded)
patchFile('node_modules/prismarine-nbt/compiler-compound.js', (src) => {
  const pattern = /if\s*\(\s*typ\.value\s*>\s*20\s*\)\s*\{\s*throw new Error\([^)]+\)\s*\}/g;
  if (pattern.test(src)) {
    return src.replace(
      pattern,
      `if (typ.value > 20) { ${MARKER} results.size += typ.size; break }`
    );
  }
  const oneLinePattern = /if\s*\(\s*typ\.value\s*>\s*20\s*\)\s*throw new Error\([^\n]+\)/g;
  if (oneLinePattern.test(src)) {
    return src.replace(
      oneLinePattern,
      `if (typ.value > 20) { ${MARKER} results.size += typ.size; break }`
    );
  }
  return src;
});
