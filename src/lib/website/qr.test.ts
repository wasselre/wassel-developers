import { describe, expect, it } from 'vitest';
import { codewords, encodeQr, formatBits, qrSvg, rsDivisor, rsRemainder, versionBits } from './qr';

describe('the QR encoder follows the standard', () => {
  it('error correction: the textbook example (HELLO WORLD, version 1-M)', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(rsRemainder(data, rsDivisor(10))).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  it('format bits for level M and each mask, and version 7 bits, as published', () => {
    const published = ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'];
    published.forEach((bits, mask) => expect(formatBits(mask).toString(2).padStart(15, '0')).toBe(bits));
    expect(versionBits(7).toString(2).padStart(18, '0')).toBe('000111110010010100');
  });

  it('reads back to the same text: format, mask, codewords and bytes', () => {
    for (const text of ['https://example-developer.test/go/board-1', 'https://example-developer.test/ar/projects/sample-52?utm_source=board&utm_medium=qr&utm_campaign=launch-2026', 'قريبًا']) {
      const q = encodeQr(text);
      const { size, modules } = q;
      expect(size).toBe(q.version * 4 + 17);
      // Finder patterns in three corners.
      for (const [x, y] of [[0, 0], [size - 7, 0], [0, size - 7]]) expect(modules[y]![x]).toBe(true);
      // The format bits name the mask that was used.
      let fmt = 0;
      for (let i = 0; i <= 5; i++) fmt |= Number(modules[i]![8]) << i;
      fmt |= Number(modules[7]![8]) << 6; fmt |= Number(modules[8]![8]) << 7; fmt |= Number(modules[8]![7]) << 8;
      for (let i = 9; i < 15; i++) fmt |= Number(modules[8]![14 - i]) << i;
      expect(fmt).toBe(formatBits(q.mask));
      // Read the data back in placement order, unmasking as a reader would.
      const masks = [(x: number, y: number) => (x + y) % 2 === 0, (_: number, y: number) => y % 2 === 0, (x: number) => x % 3 === 0, (x: number, y: number) => (x + y) % 3 === 0,
        (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0, (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0,
        (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0, (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0];
      const fresh = encodeQr(text);
      const reserved = functionModules(q.version, size);
      const bits: number[] = [];
      for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let vert = 0; vert < size; vert++) {
          for (let j = 0; j < 2; j++) {
            const x = right - j, y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
            if (!reserved[y]![x]) bits.push(Number(fresh.modules[y]![x] !== masks[q.mask]!(x, y)));
          }
        }
      }
      const expected = codewords(text).words;
      const read: number[] = [];
      for (let i = 0; i < expected.length; i++) read.push(bits.slice(i * 8, i * 8 + 8).reduce((a, b) => (a << 1) | b, 0));
      expect(read).toEqual(expected);
    }
  });

  it('draws an SVG with a quiet zone', () => {
    const svg = qrSvg('https://example-developer.test/go/x');
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 (\d+) \1"/);
    expect(svg).toContain('<path d="M4 4h1v1h-1z');
  });
});

/** Which modules are patterns (the encoder's own layout, rebuilt here to read the data). */
function functionModules(version: number, size: number): boolean[][] {
  const f = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  for (let i = 0; i < size; i++) { f[6]![i] = true; f[i]![6] = true; }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) { const x = cx! + dx, y = cy! + dy; if (x >= 0 && x < size && y >= 0 && y < size) f[y]![x] = true; }
  }
  if (version > 1) {
    const n = Math.floor(version / 7) + 2, step = Math.ceil((version * 4 + 4) / (n * 2 - 2)) * 2, pos = [6];
    for (let p = size - 7; pos.length < n; p -= step) pos.splice(1, 0, p);
    pos.forEach((ay, i) => pos.forEach((ax, j) => {
      if ((i === 0 && j === 0) || (i === 0 && j === n - 1) || (i === n - 1 && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) f[ay + dy]![ax + dx] = true;
    }));
  }
  for (let i = 0; i <= 8; i++) { f[i]![8] = true; f[8]![i] = true; }
  for (let i = 0; i < 8; i++) { f[8]![size - 1 - i] = true; f[size - 1 - i]![8] = true; }
  if (version >= 7) for (let i = 0; i < 18; i++) { const a = size - 11 + (i % 3), b = Math.floor(i / 3); f[b]![a] = true; f[a]![b] = true; }
  return f;
}
