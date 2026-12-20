import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePngRgba(size, rgba) {
  const stride = size * 4;
  const raw = Buffer.alloc(size * (stride + 1));
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

// Signed distance to a rounded box centered at (0,0) with half-extents (bx, by) and radius r
function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

// Render the geometric "C" + live dot monogram in normalized [-1, 1] coordinates
function renderIconPng(size) {
  const buf = Buffer.alloc(size * size * 4);
  const aa = 2.2 / size;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = ((x + 0.5) / size) * 2 - 1;
      const v = ((y + 0.5) / size) * 2 - 1;

      // Squircle backdrop (#09090b) with crisp subtle white rim
      const boxDist = sdRoundedBox(u, v, 0.88, 0.88, 0.36);
      const bgAlpha = 1 - smoothstep(-aa, aa, boxDist);

      let r = 11;
      let g = 11;
      let b = 14;

      // Subtle inner rim highlight
      const rim = Math.abs(boxDist + 0.025);
      const rimMix = 1 - smoothstep(0.012, 0.035, rim);
      r = Math.round(r + rimMix * 42);
      g = Math.round(g + rimMix * 42);
      b = Math.round(b + rimMix * 48);

      // Bold geometric "C" ring centered slightly left (-0.03, 0)
      const cx = u + 0.03;
      const cy = v;
      const dist = Math.hypot(cx, cy);
      const ringDist = Math.abs(dist - 0.36) - 0.115;

      // Cut open the right side of the ring cleanly between -38deg and +38deg
      const angle = Math.atan2(cy, cx);
      const cutAngle = 0.68; // ~39 degrees
      const isGap = Math.abs(angle) < cutAngle && cx > 0;
      let cMask = 0;
      if (!isGap) {
        cMask = 1 - smoothstep(-aa, aa, ringDist);
      }
      // Round the two open tips of the "C" for clean geometry
      const tipX = 0.36 * Math.cos(cutAngle) - 0.03;
      const tipY = 0.36 * Math.sin(cutAngle);
      const topTip = 1 - smoothstep(-aa, aa, Math.hypot(u - tipX, v + tipY) - 0.115);
      const botTip = 1 - smoothstep(-aa, aa, Math.hypot(u - tipX, v - tipY) - 0.115);
      cMask = Math.max(cMask, topTip, botTip);

      // Minimal chat spark square/dot sitting inside the right mouth of the "C"
      const dotDist = sdRoundedBox(u - 0.34, v, 0.095, 0.095, 0.04);
      const dotMask = 1 - smoothstep(-aa, aa, dotDist);

      const fg = Math.max(cMask, dotMask);
      if (fg > 0) {
        r = Math.round(r * (1 - fg) + 255 * fg);
        g = Math.round(g * (1 - fg) + 255 * fg);
        b = Math.round(b * (1 - fg) + 255 * fg);
      }

      const off = (y * size + x) * 4;
      buf[off] = r;
      buf[off + 1] = g;
      buf[off + 2] = b;
      buf[off + 3] = Math.round(bgAlpha * 255);
    }
  }
  return encodePngRgba(size, buf);
}

export function buildAppIcons(outIcoPath, outSvgPath) {
  const sizes = [16, 32, 48, 64, 128, 256];
  const images = sizes.map((s) => ({ size: s, png: renderIconPng(s) }));

  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // ICON
  header.writeUInt16LE(images.length, 4);

  const dirSize = 16 * images.length;
  let offset = 6 + dirSize;
  const entries = [];
  const payloads = [];

  for (const img of images) {
    const entry = Buffer.alloc(16);
    entry[0] = img.size === 256 ? 0 : img.size;
    entry[1] = img.size === 256 ? 0 : img.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4); // planes
    entry.writeUInt16LE(32, 6); // bpp
    entry.writeUInt32LE(img.png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    payloads.push(img.png);
    offset += img.png.length;
  }

  fs.mkdirSync(path.dirname(outIcoPath), { recursive: true });
  fs.writeFileSync(outIcoPath, Buffer.concat([header, ...entries, ...payloads]));

  if (outSvgPath) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect x="3" y="3" width="58" height="58" rx="16" fill="#09090b" stroke="rgba(255,255,255,0.2)" stroke-width="2"/>
  <path d="M43.2 21.6a14.5 14.5 0 1 0 0 20.8" fill="none" stroke="#ffffff" stroke-width="7.2" stroke-linecap="round"/>
  <rect x="40" y="29" width="7" height="7" rx="2" fill="#ffffff"/>
</svg>
`;
    fs.mkdirSync(path.dirname(outSvgPath), { recursive: true });
    fs.writeFileSync(outSvgPath, svg, 'utf8');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.url.replace('file:///', ''))) {
  buildAppIcons(path.join(process.cwd(), 'build', 'app.ico'), path.join(process.cwd(), 'src', 'panel', 'public', 'favicon.svg'));
  console.log('Generated build/app.ico & src/panel/public/favicon.svg');
}
