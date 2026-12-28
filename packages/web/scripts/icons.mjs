/** Draws public/icon.svg as the PNG files that phones ask for: `node packages/web/scripts/icons.mjs`. Only needed after the picture has changed. */
import { writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';

const color = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
const box = (x, y, w, h) => (px, py) => px >= x && px < x + w && py >= y && py < y + h;
const near = (px, py, cx, cy, r) => (px - cx) ** 2 + (py - cy) ** 2 <= r * r;
/** Same measures as in the SVG file, from the back to the front. */
const shapes = [
  ['#1f4b87', (x, y) => { if (y < 8 || y > 28.8) return false; const edge = 3 + (2 * (y - 8)) / 19; if (x < edge || x > 32 - edge) return false; return y < 26.8 || (x > 7 && x < 25) || near(x, y, 7, 26.8, 2) || near(x, y, 25, 26.8, 2); }],
  ['#17325c', (x, y) => box(2, 4, 28, 5)(x, y) && (y > 5.5 || (x > 3.5 && x < 28.5) || near(x, y, 3.5, 5.5, 1.5) || near(x, y, 28.5, 5.5, 1.5))],
  ['#ffffff', box(8, 12.5, 16, 10.5)],
  ...[[10, 1], [12, 2], [15, 1], [17, 1], [19, 2], [21.5, 0.5]].map(([x, w]) => ['#15202e', box(x, 15, w, 6)]),
].map(([hex, inside]) => [color(hex), inside]);

/** `part`: how much of the width the picture takes. With a background nothing is transparent, the phone cuts out its own shape. */
function draw(name, size, part, background) {
  const png = new PNG({ width: size, height: size }); const fine = 8; const scale = 32 / (size * part); const shift = (size * (1 - part)) / 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sum = [0, 0, 0]; let filled = 0;
    for (let i = 0; i < fine * fine; i++) {
      const px = (x + ((i % fine) + 0.5) / fine - shift) * scale; const py = (y + (Math.floor(i / fine) + 0.5) / fine - shift) * scale;
      const c = shapes.findLast(([, inside]) => inside(px, py))?.[0] ?? background; if (c) { filled++; c.forEach((v, n) => { sum[n] += v; }); }
    }
    if (filled > 0) png.data.set([...sum.map((v) => Math.round(v / filled)), Math.round((filled / fine ** 2) * 255)], (y * size + x) * 4);
  }
  writeFileSync(new URL(`../public/${name}.png`, import.meta.url), PNG.sync.write(png, { deflateLevel: 9 }));
}
const white = [255, 255, 255];
draw('icon-192', 192, 1); draw('icon-512', 512, 1); draw('icon-maskable-512', 512, 0.6, white); draw('apple-touch-icon', 180, 0.74, white);
