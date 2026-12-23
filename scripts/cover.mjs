// Generates cover.png (800x534) for gladys-magicmirror: plain Node, no dependency.
// Usage: node scripts/cover.mjs cover.png
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const W = 800;
const H = 534;
const px = Buffer.alloc(W * H * 3);
const set = (x, y, [r, g, b], a = 1) => {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  px[i] = px[i] * (1 - a) + r * a;
  px[i + 1] = px[i + 1] * (1 - a) + g * a;
  px[i + 2] = px[i + 2] * (1 - a) + b * a;
};

// Background: diagonal gradient, slate blue to night.
for (let y = 0; y < H; y += 1) {
  for (let x = 0; x < W; x += 1) {
    const t = (x / W + y / H) / 2;
    set(x, y, [52 - 30 * t, 74 - 40 * t, 104 - 50 * t]);
  }
}
const white = [255, 255, 255];
const disc = (cx, cy, r, color, alpha = 1) => {
  for (let y = Math.floor(cy - r - 1); y <= cy + r + 1; y += 1) {
    for (let x = Math.floor(cx - r - 1); x <= cx + r + 1; x += 1) {
      const a = Math.max(0, Math.min(1, r - Math.hypot(x - cx, y - cy) + 0.5));
      if (a > 0) set(x, y, color, a * alpha);
    }
  }
};
// Rounded rectangle, anti-aliased corners.
const box = (x0, y0, x1, y1, r, color, alpha = 1) => {
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const cx = Math.min(Math.max(x + 0.5, x0 + r), x1 - r);
      const cy = Math.min(Math.max(y + 0.5, y0 + r), y1 - r);
      const a = Math.max(0, Math.min(1, r - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5));
      if (a > 0) set(x, y, color, a * alpha);
    }
  }
};
const arc = (cx, cy, r, width, from, to, color) => {
  for (let y = Math.floor(cy - r - width); y <= cy + r + width; y += 1) {
    for (let x = Math.floor(cx - r - width); x <= cx + r + width; x += 1) {
      const ang = Math.atan2(y - cy, x - cx);
      if (ang < from || ang > to) continue;
      const a = Math.max(
        0,
        Math.min(1, width / 2 - Math.abs(Math.hypot(x - cx, y - cy) - r) + 0.5),
      );
      if (a > 0) set(x, y, color, a);
    }
  }
};

// The mirror: a wooden frame standing on the right, black glass, white modules.
disc(530, 267, 250, white, 0.05);
box(352, 44, 708, 500, 18, [20, 18, 18], 0.35);
box(344, 34, 700, 490, 18, [150, 108, 72]);
box(356, 46, 688, 478, 12, [118, 82, 52]);
box(368, 58, 676, 466, 4, [10, 11, 14]);
const bar = (x, y, w, h, color, alpha = 1) => box(x, y, x + w, y + h, h / 2, color, alpha);
const grey = [150, 152, 158];
// Clock.
arc(424, 116, 28, 4, -Math.PI, Math.PI, white);
box(422, 96, 426, 118, 2, white);
box(424, 114, 440, 118, 2, white);
bar(388, 160, 90, 8, grey);
// Weather: a sun and a cloud.
disc(612, 106, 18, [255, 206, 92]);
disc(606, 126, 14, white);
disc(626, 120, 18, white);
disc(642, 128, 12, white);
box(606, 124, 642, 140, 8, white);
bar(596, 160, 60, 8, grey);
// The message in the middle.
box(396, 220, 648, 300, 14, white, 0.14);
bar(418, 240, 110, 12, white);
bar(418, 268, 200, 8, grey);
// Lines of a calendar.
for (let i = 0; i < 4; i += 1) {
  bar(388, 350 + i * 26, 12, 12, [104, 178, 255]);
  bar(410, 352 + i * 26, [150, 110, 170, 130][i], 8, grey);
}
// Commands on the left: two switches and a brightness slider.
box(92, 250, 276, 306, 28, white, 0.12);
disc(248, 278, 20, [104, 206, 140]);
box(92, 326, 276, 382, 28, white, 0.12);
disc(120, 354, 20, grey);
bar(92, 424, 184, 10, white, 0.2);
bar(92, 424, 120, 10, [255, 206, 92]);
disc(212, 429, 14, white);

// PNG encoding.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const c = Buffer.alloc(4);
  c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;
ihdr[9] = 2;
const raw = Buffer.alloc((W * 3 + 1) * H);
for (let y = 0; y < H; y += 1) {
  raw[y * (W * 3 + 1)] = 0;
  px.copy(raw, y * (W * 3 + 1) + 1, y * W * 3, (y + 1) * W * 3);
}
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);
writeFileSync(process.argv[2] ?? 'cover.png', png);
console.log('cover', png.length, 'bytes');
