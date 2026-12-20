/* MeuTreino - icones PNG do PWA gerados a partir do desenho do icon.svg.
   Sem binario no repo: a funcao desenha os pixels e codifica PNG (zlib). */
const zlib = require('zlib');

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function hex(rgb) {
  return [parseInt(rgb.slice(1, 3), 16), parseInt(rgb.slice(3, 5), 16), parseInt(rgb.slice(5, 7), 16)];
}

/* Desenha o mesmo halter do icon.svg (viewBox 512) na grade de pixels. */
function renderPng(size, maskable) {
  const bg = hex('#0a0f1d');
  const green = hex('#10b981');
  const blue = hex('#38bdf8');
  const raw = Buffer.alloc(size * (1 + size * 4));
  // Maskable: fundo cheio e desenho dentro da zona segura (80% central).
  const scale = maskable ? 0.8 : 1;
  const offset = maskable ? 0.1 : 0;
  const radius = maskable ? 0 : 96 / 512;

  function distToSegment(px, py, x1, y1, x2, y2) {
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((px - x1) * dx + (py - y1) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const cx = x1 + t * dx;
    const cy = y1 + t * dy;
    return Math.hypot(px - cx, py - cy);
  }

  // Tracos do icon.svg em coordenadas normalizadas (0..1), espessura 34/512.
  const strokes = [
    [116, 176, 116, 336],
    [164, 140, 164, 372],
    [348, 140, 348, 372],
    [396, 176, 396, 336],
    [164, 256, 348, 256],
  ].map(([x1, y1, x2, y2]) => [x1 / 512, y1 / 512, x2 / 512, y2 / 512]);
  const halfStroke = 17 / 512;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (1 + size * 4);
    raw[rowStart] = 0; // filtro None
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      // Cantos arredondados fora do maskable: transparente fora do raio.
      let alpha = 255;
      if (radius > 0) {
        const cx = Math.max(radius, Math.min(1 - radius, u));
        const cy = Math.max(radius, Math.min(1 - radius, v));
        if (Math.hypot(u - cx, v - cy) > radius) alpha = 0;
      }
      const du = (u - offset) / scale;
      const dv = (v - offset) / scale;
      let color = bg;
      for (const [x1, y1, x2, y2] of strokes) {
        if (distToSegment(du, dv, x1, y1, x2, y2) <= halfStroke) { color = green; break; }
      }
      if (Math.hypot(du - 0.5, dv - 0.5) <= 26 / 512) color = blue;
      const i = rowStart + 1 + x * 4;
      raw[i] = color[0];
      raw[i + 1] = color[1];
      raw[i + 2] = color[2];
      raw[i + 3] = alpha;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const cache = {};
function iconPng(size, maskable) {
  const key = size + (maskable ? '-maskable' : '');
  if (!cache[key]) cache[key] = renderPng(size, maskable);
  return cache[key];
}

module.exports = (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const size = url.searchParams.get('size') === '192' ? 192 : 512;
  const maskable = url.searchParams.get('maskable') === '1';
  const png = iconPng(size, maskable);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Content-Length', png.length);
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.end(png);
};
module.exports.renderPng = renderPng;
