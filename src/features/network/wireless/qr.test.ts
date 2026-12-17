import { describe, expect, test } from 'bun:test';
import { encodeQr, formatBits, rsRemainder, versionBits } from './qr';

describe('QR building blocks', () => {
  test('Reed-Solomon remainder matches the HELLO WORLD 1-M example of the specification', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(rsRemainder(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  });

  test('format and version information are BCH coded', () => {
    expect(formatBits('L', 4)).toBe(0b110011000101111);
    expect(formatBits('M', 0)).toBe(0b101010000010010);
    expect(formatBits('H', 7)).toBe(0b000100000111011);
    expect(versionBits(7)).toBe(0b000111110010010100);
  });
});

function readFormat(m: boolean[][]) {
  const bit = (x: number, y: number) => (m[y]?.[x] ? 1 : 0);
  const bits = [0, 1, 2, 3, 4, 5].map((i) => bit(8, i)).concat([bit(8, 7), bit(8, 8), bit(7, 8)]);
  for (let i = 9; i < 15; i++) bits.push(bit(14 - i, 8));
  return bits.reduce<number>((acc, b, i) => acc | (b << i), 0);
}

describe('encodeQr', () => {
  test('picks the smallest version and draws finder and timing patterns', () => {
    const m = encodeQr('WIFI:T:WPA;S:Home;P:secret123;;', 'M');
    expect(m.length).toBe(29);
    const size = m.length;
    for (const [x0, y0] of [
      [0, 0],
      [size - 7, 0],
      [0, size - 7],
    ] as const) {
      expect(m[y0]?.slice(x0, x0 + 7)).toEqual([true, true, true, true, true, true, true]);
      expect(m[y0 + 1]?.slice(x0, x0 + 7)).toEqual([true, false, false, false, false, false, true]);
      expect(m[y0 + 3]?.slice(x0, x0 + 7)).toEqual([true, false, true, true, true, false, true]);
    }
    for (let i = 8; i < size - 8; i++) expect(m[6]?.[i]).toBe(i % 2 === 0);
  });

  test('stores the requested error correction level in the format bits', () => {
    for (const ecc of ['L', 'M', 'Q', 'H'] as const) {
      const m = encodeQr('hello', ecc);
      const read = readFormat(m);
      const masks = [0, 1, 2, 3, 4, 5, 6, 7].filter((k) => formatBits(ecc, k) === read);
      expect(masks.length).toBe(1);
    }
  });

  test('grows with content and error correction, and places version information from version 7', () => {
    expect(encodeQr('x'.repeat(17), 'L').length).toBe(21);
    expect(encodeQr('x'.repeat(18), 'L').length).toBe(25);
    expect(encodeQr('x'.repeat(14), 'H').length).toBe(25);
    const big = encodeQr('x'.repeat(200), 'M');
    const size = big.length;
    const ver = (size - 17) / 4;
    expect(ver).toBe(10);
    for (let i = 0; i < 18; i++) {
      const bit = ((versionBits(ver) >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      expect(big[b]?.[a]).toBe(bit);
      expect(big[a]?.[b]).toBe(bit);
    }
    expect(() => encodeQr('x'.repeat(3000), 'H')).toThrow();
  });
});

// Reads the payload back from a single-block version 1-2 symbol, as a scanner would.
function decodeSmall(m: boolean[][]) {
  const size = m.length;
  const ver = (size - 17) / 4;
  const fn = (x: number, y: number) =>
    x === 6 ||
    y === 6 ||
    (x <= 8 && y <= 8) ||
    (x >= size - 8 && y <= 8) ||
    (x <= 8 && y >= size - 8) ||
    (ver >= 2 && Math.abs(x - (size - 7)) <= 2 && Math.abs(y - (size - 7)) <= 2);
  const read = readFormat(m);
  const ecc = (['L', 'M', 'Q', 'H'] as const).find((e) =>
    [0, 1, 2, 3, 4, 5, 6, 7].some((k) => formatBits(e, k) === read),
  );
  const mask = [0, 1, 2, 3, 4, 5, 6, 7].find((k) => ecc && formatBits(ecc, k) === read) ?? -1;
  const masks = [
    (x: number, y: number) => (x + y) % 2 === 0,
    (_: number, y: number) => y % 2 === 0,
    (x: number) => x % 3 === 0,
    (x: number, y: number) => (x + y) % 3 === 0,
    (x: number, y: number) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
    (x: number, y: number) => ((x * y) % 2) + ((x * y) % 3) === 0,
    (x: number, y: number) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
    (x: number, y: number) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
  ];
  const bits: number[] = [];
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++)
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (fn(x, y)) continue;
        bits.push((m[y]?.[x] ? 1 : 0) ^ (masks[mask]?.(x, y) ? 1 : 0));
      }
  }
  const num = (from: number, n: number) => parseInt(bits.slice(from, from + n).join(''), 2);
  const len = num(4, 8);
  const bytes = Array.from({ length: len }, (_, i) => num(12 + i * 8, 8));
  return { mode: num(0, 4), text: new TextDecoder().decode(new Uint8Array(bytes)) };
}

test('round-trips the payload of small symbols', () => {
  for (const ecc of ['L', 'M', 'Q', 'H'] as const)
    for (const text of ['WIFI:S:x;;', 'WIFI:T:WPA;S:Caf%C3%A9;P:pw;;']) {
      const m = encodeQr(text, ecc);
      if (m.length > 25) continue;
      expect(decodeSmall(m)).toEqual({ mode: 4, text });
    }
});
