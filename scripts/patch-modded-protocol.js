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

const arraySizePatcher = (src) => {
  // Cocokkan segala bentuk kutip (", ', `) untuk throw Error array size abnormally large
  const regex = /throw new Error\((?:`[^`]*array size is abnormally large[^`]*`|"[^"]*array size is abnormally large[^"]*"(?:\s*\+\s*[^)\n]+)?|'[^']*array size is abnormally large[^']*'(?:\s*\+\s*[^)\n]+)?)\)/g;
  if (regex.test(src)) {
    return src.replace(regex, `${MARKER} return { value: [], size: countSize }`);
  }
  return src;
};

// 1. Patch protodef (compiler-structures.js dan compiler.js)
patchFile('node_modules/protodef/src/datatypes/compiler-structures.js', arraySizePatcher);
patchFile('node_modules/protodef/src/compiler.js', arraySizePatcher);

// 2. Patch prismarine-nbt compiler-compound.js
patchFile('node_modules/prismarine-nbt/compiler-compound.js', (src) => {
  const blockPattern = /if\s*\(\s*typ\.value\s*>\s*20\s*\)\s*\{\s*throw new Error\([^)]+\)\s*\}/g;
  if (blockPattern.test(src)) {
    return src.replace(blockPattern, `if (typ.value > 20) { ${MARKER} results.size += typ.size; break }`);
  }
  const linePattern = /if\s*\(\s*typ\.value\s*>\s*20\s*\)\s*throw new Error\([^\n]+\)/g;
  if (linePattern.test(src)) {
    return src.replace(linePattern, `if (typ.value > 20) { ${MARKER} results.size += typ.size; break }`);
  }
  return src;
});
