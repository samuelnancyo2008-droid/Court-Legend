import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../client/public/icons');
fs.mkdirSync(outDir, { recursive: true });

// CRC32-Tabelle für gültige PNG-Chunks
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // Filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Rendert ein gestochen scharfes, 4x4-supersampled Swiss-Minimalist Tennis-Icon:
 * Tiefschwarz (#050505), präziser weißer Court-Rahmen und leuchtend gelber (#FFD600) Tennisball mit Naht.
 */
function renderIconRgba(size, maskable = false) {
  const buf = Buffer.alloc(size * size * 4);
  const scale = maskable ? 0.76 : 0.9;
  const samples = 3;

  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let rAcc = 0;
      let gAcc = 0;
      let bAcc = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          // Normierte Koordinaten in [-1, 1]
          const nx = (((px + (sx + 0.5) / samples) / size) * 2 - 1) / scale;
          const ny = (((py + (sy + 0.5) / samples) / size) * 2 - 1) / scale;

          // Hintergrund: Tiefschwarz #050505 mit minimalem dunklem Verlauf
          const radial = Math.hypot(nx, ny);
          const bgBoost = Math.max(0, 1 - radial * 0.75) * 9;
          let r = 5 + bgBoost;
          let g = 5 + bgBoost;
          let b = 6 + bgBoost;

          // Feine geometrische Court-Ringlinie (1px Swiss Pro-Sport Look)
          const ringDist = Math.abs(radial - 0.86);
          const ringAlpha = 1 - smoothstep(0.012, 0.022, ringDist);
          r = r * (1 - ringAlpha * 0.24) + 255 * (ringAlpha * 0.24);
          g = g * (1 - ringAlpha * 0.24) + 255 * (ringAlpha * 0.24);
          b = b * (1 - ringAlpha * 0.24) + 255 * (ringAlpha * 0.24);

          // Zentraler Signalgelb-Tennisball (#FFD600)
          const ballRadius = 0.54;
          const ballAlpha = 1 - smoothstep(ballRadius - 0.014, ballRadius + 0.014, radial);

          if (ballAlpha > 0) {
            // Subtiler 3D-Lichtverlauf auf dem Ball (oben-links heller)
            const light = clamp01(0.92 - (nx * 0.22 + ny * 0.34));
            let br = 255 * (0.86 + light * 0.14);
            let bg = 214 * (0.84 + light * 0.16);
            let bb = 0 + light * 18;

            // Klassische geschwungene Tennisball-Naht (2 gegenüberliegende Bögen)
            const dSeamLeft = Math.abs(Math.hypot(nx + 0.64, ny) - 0.44);
            const dSeamRight = Math.abs(Math.hypot(nx - 0.64, ny) - 0.44);
            const dSeam = Math.min(dSeamLeft, dSeamRight);
            const seamAlpha = 1 - smoothstep(0.028, 0.042, dSeam);

            // Tiefschwarze Naht schneidet knackig in den gelben Ball
            br = br * (1 - seamAlpha) + 5 * seamAlpha;
            bg = bg * (1 - seamAlpha) + 5 * seamAlpha;
            bb = bb * (1 - seamAlpha) + 6 * seamAlpha;

            r = r * (1 - ballAlpha) + br * ballAlpha;
            g = g * (1 - ballAlpha) + bg * ballAlpha;
            b = b * (1 - ballAlpha) + bb * ballAlpha;
          }

          rAcc += r;
          gAcc += g;
          bAcc += b;
        }
      }

      const inv = 1 / (samples * samples);
      const idx = (py * size + px) * 4;
      buf[idx] = Math.round(clamp01((rAcc * inv) / 255) * 255);
      buf[idx + 1] = Math.round(clamp01((gAcc * inv) / 255) * 255);
      buf[idx + 2] = Math.round(clamp01((bAcc * inv) / 255) * 255);
      buf[idx + 3] = 255;
    }
  }

  return buf;
}

const targets = [
  { file: 'apple-touch-icon-180.png', size: 180, maskable: false },
  { file: 'icon-192.png', size: 192, maskable: false },
  { file: 'icon-512.png', size: 512, maskable: false },
  { file: 'icon-maskable-512.png', size: 512, maskable: true },
];

for (const t of targets) {
  const rgba = renderIconRgba(t.size, t.maskable);
  const png = encodePng(t.size, t.size, rgba);
  const dest = path.join(outDir, t.file);
  fs.writeFileSync(dest, png);
  console.log(`[icons] erstellt: ${t.file} (${t.size}x${t.size}, ${png.length} Bytes)`);
}

const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="112" fill="#050505"/>
  <circle cx="256" cy="256" r="198" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="5"/>
  <circle cx="256" cy="256" r="124" fill="#FFD600"/>
  <clipPath id="ball-clip"><circle cx="256" cy="256" r="124"/></clipPath>
  <g clip-path="url(#ball-clip)" fill="none" stroke="#050505" stroke-width="18">
    <circle cx="108" cy="256" r="102"/>
    <circle cx="404" cy="256" r="102"/>
  </g>
</svg>
`;
fs.writeFileSync(path.join(outDir, 'favicon.svg'), faviconSvg, 'utf-8');
console.log('[icons] erstellt: favicon.svg');
