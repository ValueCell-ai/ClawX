// @vitest-environment node
import { readFileSync } from 'node:fs';
import sharp from 'sharp';
import { expect, it } from 'vitest';

it('ships decodable Windows icon frames for the tray and taskbar at common display scales', async () => {
  const ico = readFileSync(new URL('../../resources/icons/icon.ico', import.meta.url));
  expect(ico.readUInt16LE(2)).toBe(1);
  const count = ico.readUInt16LE(4);
  const sizes = new Set<number>();
  for (let i = 0; i < count; i++) {
    const entry = 6 + 16 * i;
    const size = ico[entry] || 256;
    const length = ico.readUInt32LE(entry + 8);
    const start = ico.readUInt32LE(entry + 12);
    const frame = ico.subarray(start, start + length);
    expect(frame.length).toBe(length);
    expect(ico[entry + 1] || 256).toBe(size);
    const { info } = await sharp(frame).raw().toBuffer({ resolveWithObject: true });
    expect(info).toMatchObject({ width: size, height: size, channels: 4 });
    sizes.add(size);
  }

  expect(sizes.size).toBe(count);
  for (const scale of [1, 1.25, 1.5, 1.75, 2]) {
    for (const logicalSize of [16, 24, 32]) {
      expect(sizes.has(logicalSize * scale)).toBe(true);
    }
  }
  expect(sizes.has(256)).toBe(true);
});
