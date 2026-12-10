// Génère les icônes de Tirelire (pièce partagée 20 % / 80 %) avec sharp.
import { createRequire } from 'node:module';
const sharp = createRequire(import.meta.url)('sharp');   // npm install sharp
import { writeFileSync, mkdirSync } from 'node:fs';

const out = process.argv[2];
mkdirSync(out, { recursive: true });

const G = '#00a862', INK = '#0b0b10', OR = '#ff6a2b', W = '#ffffff';
const P = (cx, cy, r, a) => [cx + r * Math.cos(a * Math.PI / 180), cy + r * Math.sin(a * Math.PI / 180)];
function arc(cx, cy, r, a0, a1) {
  const [x0, y0] = P(cx, cy, r, a0), [x1, y1] = P(cx, cy, r, a1);
  const large = (a1 - a0) % 360 > 180 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)}A${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}
// Anneau : 20 % orange (de -90° à -18°), 80 % blanc, petits espaces aux jonctions.
function ring({ cx = 256, cy = 256, r = 150, w = 62, gap = 5, c80 = W, c20 = OR } = {}) {
  return `<path d="${arc(cx, cy, r, -90 + gap, -18 - gap)}" fill="none" stroke="${c20}" stroke-width="${w}"/>` +
         `<path d="${arc(cx, cy, r, -18 + gap, 270 - gap)}" fill="none" stroke="${c80}" stroke-width="${w}"/>`;
}
const svg = (body, bg = G, rx = 0) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">` +
  (bg ? `<rect width="512" height="512" rx="${rx}" fill="${bg}"/>` : '') + body + `</svg>`;

const variants = {
  A: svg(ring({ c80: INK }), G),            // fond vert, 80 % encre, 20 % orange
  B: svg(ring({ c80: W }), G),              // fond vert, 80 % blanc
  C: svg(ring({ c80: G }), INK),            // fond encre, 80 % vert
};
if (process.argv[3] === 'preview') {
  const tiles = await Promise.all(Object.values(variants).map(s => sharp(Buffer.from(s)).resize(256, 256).png().toBuffer()));
  await sharp({ create: { width: 256 * 3 + 40, height: 256, channels: 4, background: '#f2f2f2' } })
    .composite(tiles.map((t, i) => ({ input: t, left: i * (256 + 20), top: 0 })))
    .png().toFile(out + '/_preview.png');
  process.exit(0);
}
const pick = process.argv[3] || 'C';
const full = variants[pick];
const rounded = full.replace('rx="0"', 'rx="112"');
const png = (s, size, file) => sharp(Buffer.from(s)).resize(size, size).png({ compressionLevel: 9 }).toFile(`${out}/${file}`);
await png(rounded, 192, 'icon-192.png');
await png(rounded, 512, 'icon-512.png');
await png(full, 512, 'icon-maskable-512.png');
await png(full, 180, 'apple-touch-icon.png');
await png(rounded, 32, 'favicon-32.png');
// Badge Android : silhouette blanche sur fond transparent.
const badge = svg(ring({ r: 160, w: 84, gap: 7, c80: W, c20: W }), null);
await png(badge, 96, 'badge-96.png');
writeFileSync(`${out}/favicon.svg`, rounded);
console.log('icônes OK :', pick);
