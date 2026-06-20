// One-off: compress generated feature illustrations into web-ready WebP.
// Run: node scripts/optimize-images.js
const path = require('path');
const fs = require('fs');
const sharp = require('sharp');

const SRC_DIR = 'C:/Users/Professional/Downloads/рисунки'; // .../рисунки
const OUT_DIR = path.join(__dirname, '..', 'public', 'images');

const MAP = [
  { src: 'Gemini_Generated_Image_qns1g0qns1g0qns1.png', out: 'feature-home.webp' },
  { src: 'Gemini_Generated_Image_c0eyglc0eyglc0ey.png', out: 'feature-walks.webp' },
  { src: 'Gemini_Generated_Image_a7ayyga7ayyga7ay.png', out: 'feature-photos.webp' },
];

(async () => {
  for (const { src, out } of MAP) {
    const inPath = path.join(SRC_DIR, src);
    const outPath = path.join(OUT_DIR, out);
    const meta = await sharp(inPath).metadata();
    await sharp(inPath)
      .resize({ width: 900, withoutEnlargement: true })
      .webp({ quality: 80 })
      .toFile(outPath);
    const before = fs.statSync(inPath).size;
    const after = fs.statSync(outPath).size;
    console.log(
      `${out}: ${meta.width}x${meta.height} -> width<=900, ` +
        `${(before / 1024).toFixed(0)}KB -> ${(after / 1024).toFixed(0)}KB`
    );
  }
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
