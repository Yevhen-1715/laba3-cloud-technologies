import { crc32, deflateSync } from 'node:zlib';

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

// «Знімок» камери: градієнт із колом, положення якого залежить від часу.
export function renderSnapshot(time = Date.now(), width = 320, height = 240) {
  const rowSize = width * 3 + 1; // перший байт рядка — тип фільтра PNG (0)
  const pixels = Buffer.alloc(rowSize * height);
  const cx = (time / 50) % width;
  const cy = height / 2 + Math.sin(time / 3000) * 60;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * rowSize + 1 + x * 3;
      const inside = (x - cx) ** 2 + (y - cy) ** 2 < 900;
      pixels[i] = inside ? 250 : (x * 255) / width;
      pixels[i + 1] = inside ? 210 : (y * 255) / height;
      pixels[i + 2] = inside ? 60 : 140;
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 біт на канал, RGB

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
