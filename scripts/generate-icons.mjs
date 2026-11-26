import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Minimal pure-Node PNG encoder for generating crisp app icons
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }
  const compressed = zlib.deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function drawIcon(size, { circle = false, transparentBg = false } = {}) {
  const buf = Buffer.alloc(size * size * 4);
  const r = size * 0.22;

  const insideShape = (x, y) => {
    if (transparentBg) return true;
    if (circle) {
      return Math.hypot(x - size / 2, y - size / 2) <= size * 0.48;
    }
    if (x >= r && x <= size - r) return true;
    if (y >= r && y <= size - r) return true;
    const cx = x < r ? r : size - r;
    const cy = y < r ? r : size - r;
    return (x - cx) ** 2 + (y - cy) ** 2 <= r ** 2;
  };

  const isLetterM = (nx, ny, scale = 1) => {
    const sx = nx / scale;
    const sy = ny / scale;
    if (sy < -0.38 || sy > 0.38) return false;
    if (sx >= -0.44 && sx <= -0.28) return true;
    if (sx >= 0.28 && sx <= 0.44) return true;
    if (sx >= -0.38 && sx <= 0.02) {
      const targetY = -0.38 + ((sx + 0.36) / 0.36) * 0.46;
      if (Math.abs(sy - targetY) <= 0.11 && sy <= 0.14) return true;
    }
    if (sx >= -0.02 && sx <= 0.38) {
      const targetY = 0.08 - (sx / 0.36) * 0.46;
      if (Math.abs(sy - targetY) <= 0.11 && sy <= 0.14) return true;
    }
    return false;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      if (!insideShape(x, y)) {
        buf[idx + 3] = 0;
        continue;
      }
      const nx = (x / size) * 2 - 1;
      const ny = (y / size) * 2 - 1;
      const scale = transparentBg ? 0.65 : 1;
      const dist = Math.hypot(nx, ny);
      const onRing = dist > 0.72 * scale && dist < 0.78 * scale;
      const onM = isLetterM(nx, ny, scale);

      if (transparentBg) {
        if (onM) {
          buf[idx] = 255; buf[idx + 1] = 255; buf[idx + 2] = 255; buf[idx + 3] = 255;
        } else if (onRing) {
          buf[idx] = 253; buf[idx + 1] = 230; buf[idx + 2] = 138; buf[idx + 3] = 255;
        } else {
          buf[idx + 3] = 0;
        }
        continue;
      }

      const grad = Math.min(1, Math.max(0, (x + y) / (2 * size)));
      let cr = Math.round(15 * (1 - grad) + 6 * grad);
      let cg = Math.round(118 * (1 - grad) + 95 * grad);
      let cb = Math.round(110 * (1 - grad) + 70 * grad);

      if (onRing) {
        cr = 253; cg = 230; cb = 138;
      }
      if (onM) {
        cr = 255; cg = 255; cb = 255;
      }

      buf[idx] = cr;
      buf[idx + 1] = cg;
      buf[idx + 2] = cb;
      buf[idx + 3] = 255;
    }
  }
  return encodePng(size, size, buf);
}

const pubDir = path.join(process.cwd(), 'public');
fs.mkdirSync(pubDir, { recursive: true });
fs.writeFileSync(path.join(pubDir, 'icon-192.png'), drawIcon(192));
fs.writeFileSync(path.join(pubDir, 'icon-512.png'), drawIcon(512));

// Also update Android mipmap launcher icons if android/ exists
const resDir = path.join(process.cwd(), 'android', 'app', 'src', 'main', 'res');
if (fs.existsSync(resDir)) {
  const densities = [
    ['mdpi', 48, 108],
    ['hdpi', 72, 162],
    ['xhdpi', 96, 216],
    ['xxhdpi', 144, 324],
    ['xxxhdpi', 192, 432],
  ];
  for (const [dpi, icSize, fgSize] of densities) {
    const dir = path.join(resDir, `mipmap-${dpi}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'ic_launcher.png'), drawIcon(icSize));
    fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), drawIcon(icSize, { circle: true }));
    fs.writeFileSync(path.join(dir, 'ic_launcher_foreground.png'), drawIcon(fgSize, { transparentBg: true }));
  }
  const bgXmlPath = path.join(resDir, 'values', 'ic_launcher_background.xml');
  fs.writeFileSync(
    bgXmlPath,
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0F766E</color>\n</resources>\n`
  );
  console.log('Generated PWA and Android launcher icons');
} else {
  console.log('Generated PWA icons');
}
