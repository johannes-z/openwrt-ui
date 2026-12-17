// Minimal QR code encoder (ISO/IEC 18004, byte mode only), following Project Nayuki's reference algorithm.

export type Ecc = 'L' | 'M' | 'Q' | 'H';

const ECC_ORDER: Record<Ecc, number> = { L: 0, M: 1, Q: 2, H: 3 };
// Format bits of each level (L=01, M=00, Q=11, H=10).
const ECC_FORMAT: Record<Ecc, number> = { L: 1, M: 0, Q: 3, H: 2 };

// Per version 1..40 (index 0 unused), rows L, M, Q, H.
const ECC_PER_BLOCK = [
  [
    -1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  [
    -1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28,
    28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
  ],
  [
    -1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
  [
    -1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30,
    30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30,
  ],
];
const BLOCKS = [
  [
    -1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19,
    19, 20, 21, 22, 24, 25,
  ],
  [
    -1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31,
    33, 35, 37, 38, 40, 43, 45, 47, 49,
  ],
  [
    -1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43,
    45, 48, 51, 53, 56, 59, 62, 65, 68,
  ],
  [
    -1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48,
    51, 54, 57, 60, 63, 66, 70, 74, 77, 81,
  ],
];

function rawModules(ver: number) {
  let n = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const align = Math.floor(ver / 7) + 2;
    n -= (25 * align - 10) * align - 55;
    if (ver >= 7) n -= 36;
  }
  return n;
}

const dataCodewords = (ver: number, e: number) =>
  Math.floor(rawModules(ver) / 8) - (ECC_PER_BLOCK[e]?.[ver] ?? 0) * (BLOCKS[e]?.[ver] ?? 0);

function gfMul(x: number, y: number) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function rsDivisor(degree: number) {
  const out = new Array<number>(degree).fill(0);
  out[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      out[j] = gfMul(out[j] ?? 0, root) ^ (out[j + 1] ?? 0);
    }
    root = gfMul(root, 2);
  }
  return out;
}

export function rsRemainder(data: number[], degree: number) {
  const div = rsDivisor(degree);
  const out = new Array<number>(degree).fill(0);
  for (const b of data) {
    const factor = b ^ (out.shift() ?? 0);
    out.push(0);
    div.forEach((d, i) => (out[i] = (out[i] ?? 0) ^ gfMul(d, factor)));
  }
  return out;
}

// 15-bit format information: 2 ECC bits + 3 mask bits, BCH protected, XOR-masked.
export function formatBits(ecc: Ecc, mask: number) {
  const data = (ECC_FORMAT[ecc] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

export function versionBits(ver: number) {
  let rem = ver;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (ver << 12) | rem;
}

function alignmentPositions(ver: number) {
  if (ver === 1) return [];
  const n = Math.floor(ver / 7) + 2;
  const step = ver === 32 ? 26 : Math.ceil((ver * 4 + 4) / (n * 2 - 2)) * 2;
  const out = [6];
  for (let pos = ver * 4 + 10; out.length < n; pos -= step) out.splice(1, 0, pos);
  return out;
}

const MASKS: ((x: number, y: number) => boolean)[] = [
  (x, y) => (x + y) % 2 === 0,
  (_, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

class Matrix {
  readonly m: boolean[][];
  readonly fn: boolean[][];
  constructor(readonly size: number) {
    this.m = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
    this.fn = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  }
  get(x: number, y: number) {
    return this.m[y]?.[x] === true;
  }
  set(x: number, y: number, dark: boolean, isFn = true) {
    const row = this.m[y];
    const frow = this.fn[y];
    if (!row || !frow || x < 0 || x >= this.size) return;
    row[x] = dark;
    if (isFn) frow[x] = true;
  }
  isFn(x: number, y: number) {
    return this.fn[y]?.[x] === true;
  }
}

function drawFunctionPatterns(q: Matrix, ver: number) {
  const size = q.size;
  for (let i = 0; i < size; i++) {
    q.set(6, i, i % 2 === 0);
    q.set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const) {
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const d = Math.max(Math.abs(dx), Math.abs(dy));
        q.set(cx + dx, cy + dy, d !== 2 && d !== 4);
      }
  }
  const pos = alignmentPositions(ver);
  for (let i = 0; i < pos.length; i++)
    for (let j = 0; j < pos.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === pos.length - 1) || (i === pos.length - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
          q.set((pos[i] ?? 0) + dx, (pos[j] ?? 0) + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  drawFormat(q, 'M', 0);
  if (ver >= 7) {
    const bits = versionBits(ver);
    for (let i = 0; i < 18; i++) {
      const bit = ((bits >>> i) & 1) === 1;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      q.set(a, b, bit);
      q.set(b, a, bit);
    }
  }
}

function drawFormat(q: Matrix, ecc: Ecc, mask: number) {
  const bits = formatBits(ecc, mask);
  const bit = (i: number) => ((bits >>> i) & 1) === 1;
  const size = q.size;
  for (let i = 0; i <= 5; i++) q.set(8, i, bit(i));
  q.set(8, 7, bit(6));
  q.set(8, 8, bit(7));
  q.set(7, 8, bit(8));
  for (let i = 9; i < 15; i++) q.set(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) q.set(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) q.set(8, size - 15 + i, bit(i));
  q.set(8, size - 8, true);
}

function drawCodewords(q: Matrix, data: number[]) {
  let i = 0;
  const size = q.size;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++)
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (!q.isFn(x, y) && i < data.length * 8) {
          q.set(x, y, (((data[i >>> 3] ?? 0) >>> (7 - (i & 7))) & 1) === 1, false);
          i++;
        }
      }
  }
}

function applyMask(q: Matrix, mask: number) {
  const f = MASKS[mask];
  if (!f) return;
  for (let y = 0; y < q.size; y++)
    for (let x = 0; x < q.size; x++) if (!q.isFn(x, y) && f(x, y)) q.set(x, y, !q.get(x, y), false);
}

function penalty(q: Matrix) {
  const size = q.size;
  let score = 0;
  const line = (get: (i: number, j: number) => boolean) => {
    for (let i = 0; i < size; i++) {
      let run = 1;
      const seq: boolean[] = [];
      for (let j = 0; j < size; j++) {
        const c = get(i, j);
        seq.push(c);
        if (j > 0 && c === get(i, j - 1)) {
          run++;
          if (run === 5) score += 3;
          else if (run > 5) score++;
        } else run = 1;
      }
      // Finder-like 1:1:3:1:1 runs with four light modules on one side.
      const padded = [false, false, false, false, ...seq, false, false, false, false];
      for (let j = 0; j + 11 <= padded.length; j++) {
        const w = padded
          .slice(j, j + 11)
          .map((b) => (b ? 1 : 0))
          .join('');
        if (w === '10111010000' || w === '00001011101') score += 40;
      }
    }
  };
  line((i, j) => q.get(j, i));
  line((i, j) => q.get(i, j));
  let dark = 0;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (q.get(x, y)) dark++;
      if (x < size - 1 && y < size - 1) {
        const c = q.get(x, y);
        if (c === q.get(x + 1, y) && c === q.get(x, y + 1) && c === q.get(x + 1, y + 1)) score += 3;
      }
    }
  const total = size * size;
  score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

export function encodeQr(text: string, ecc: Ecc = 'M'): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)];
  const e = ECC_ORDER[ecc];
  let ver = 1;
  for (; ver <= 40; ver++) {
    const bits = 4 + (ver < 10 ? 8 : 16) + bytes.length * 8;
    if (bits <= dataCodewords(ver, e) * 8) break;
  }
  if (ver > 40) throw new Error('Text too long for a QR code');
  const capacity = dataCodewords(ver, e) * 8;
  const bits: number[] = [];
  const put = (v: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1);
  };
  put(4, 4);
  put(bytes.length, ver < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, capacity - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));

  const numBlocks = BLOCKS[e]?.[ver] ?? 1;
  const eccLen = ECC_PER_BLOCK[e]?.[ver] ?? 0;
  const raw = Math.floor(rawModules(ver) / 8);
  const shortBlocks = numBlocks - (raw % numBlocks);
  const shortLen = Math.floor(raw / numBlocks);
  const blocks: number[][] = [];
  for (let i = 0, k = 0; i < numBlocks; i++) {
    const len = shortLen - eccLen + (i < shortBlocks ? 0 : 1);
    const d = data.slice(k, k + len);
    k += len;
    const ec = rsRemainder(d, eccLen);
    if (i < shortBlocks) d.push(0);
    blocks.push([...d, ...ec]);
  }
  const interleaved: number[] = [];
  for (let i = 0; i < (blocks[0]?.length ?? 0); i++)
    blocks.forEach((b, j) => {
      if (i !== shortLen - eccLen || j >= shortBlocks) interleaved.push(b[i] ?? 0);
    });

  let best: Matrix | undefined;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const q = new Matrix(ver * 4 + 17);
    drawFunctionPatterns(q, ver);
    drawCodewords(q, interleaved);
    applyMask(q, mask);
    drawFormat(q, ecc, mask);
    const s = penalty(q);
    if (s < bestScore) {
      bestScore = s;
      best = q;
    }
  }
  return best?.m ?? [];
}
