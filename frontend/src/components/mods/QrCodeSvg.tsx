import { useMemo } from 'react';

// Byte mode, error correction level L. All five versions have one RS block.
const versions = [
  { data: 19, ecc: 7 },
  { data: 34, ecc: 10 },
  { data: 55, ecc: 15 },
  { data: 80, ecc: 20 },
  { data: 108, ecc: 26 },
];

function gfMultiply(a: number, b: number): number {
  let result = 0;
  while (b !== 0) {
    if (b & 1) result ^= a;
    a = (a << 1) ^ (a & 0x80 ? 0x11d : 0);
    b >>>= 1;
  }
  return result;
}

function reedSolomon(codewords: number[], degree: number): number[] {
  const divisor = Array<number>(degree).fill(0);
  divisor[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      divisor[j] = gfMultiply(divisor[j], root) ^ (divisor[j + 1] ?? 0);
    }
    root = gfMultiply(root, 2);
  }
  const remainder = Array<number>(degree).fill(0);
  for (const word of codewords) {
    const factor = word ^ (remainder.shift() ?? 0);
    remainder.push(0);
    for (let j = 0; j < degree; j++) remainder[j] ^= gfMultiply(divisor[j], factor);
  }
  return remainder;
}

export function encodeQR(value: string): boolean[][] | null {
  // Steam challenge URLs are ASCII and fit in at most version 5-L.
  if (!/^[\x20-\x7E]{1,106}$/.test(value)) return null;
  const payload = Array.from(value, (char) => char.charCodeAt(0));
  const version = versions.findIndex(({ data }) => payload.length + 2 <= data);
  const { data, ecc } = versions[version];
  const bits: number[] = [];
  const append = (word: number, width: number) => {
    for (let bit = width - 1; bit >= 0; bit--) bits.push((word >>> bit) & 1);
  };
  append(0b0100, 4);
  append(payload.length, 8);
  for (const byte of payload) append(byte, 8);
  append(0, 4);
  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    codewords.push(bits.slice(i, i + 8).reduce((word, bit) => (word << 1) | bit, 0));
  }
  for (let i = codewords.length; i < data; i++) codewords.push((i - bits.length / 8) % 2 === 0 ? 0xec : 0x11);
  codewords.push(...reedSolomon(codewords, ecc));

  const size = 21 + version * 4;
  const grid = () => Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved = grid();
  const matrix = grid();
  const draw = (x: number, y: number, dark: boolean) => {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    reserved[y][x] = true;
    matrix[y][x] = dark;
  };
  for (let i = 0; i < size; i++) {
    draw(6, i, i % 2 === 0);
    draw(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let y = -4; y <= 4; y++) {
      for (let x = -4; x <= 4; x++) {
        const distance = Math.max(Math.abs(x), Math.abs(y));
        draw(cx + x, cy + y, distance !== 2 && distance !== 4);
      }
    }
  }
  if (version > 0) {
    for (let y = -2; y <= 2; y++) {
      for (let x = -2; x <= 2; x++) {
        draw(size - 7 + x, size - 7 + y, Math.max(Math.abs(x), Math.abs(y)) !== 1);
      }
    }
  }

  // Level L, mask 0. Both copies of the BCH format word are 0x77c4.
  const format = (i: number) => Boolean((0x77c4 >>> i) & 1);
  for (let i = 0; i < 6; i++) draw(8, i, format(i));
  draw(8, 7, format(6));
  draw(8, 8, format(7));
  draw(7, 8, format(8));
  for (let i = 9; i < 15; i++) draw(14 - i, 8, format(i));
  for (let i = 0; i < 8; i++) draw(size - 1 - i, 8, format(i));
  for (let i = 8; i < 15; i++) draw(8, size - 15 + i, format(i));
  draw(8, size - 8, true);

  let index = 0;
  let upwards = true;
  for (let right = size - 1; right > 0; right -= 2) {
    if (right === 6) right--;
    for (let step = 0; step < size; step++) {
      const y = upwards ? size - 1 - step : step;
      for (let x = right; x >= right - 1; x--) {
        if (reserved[y][x]) continue;
        const bit = Boolean(((codewords[index >>> 3] ?? 0) >>> (7 - (index & 7))) & 1);
        matrix[y][x] = bit !== ((x + y) % 2 === 0);
        index++;
      }
    }
    upwards = !upwards;
  }
  return matrix;
}

export function QrCodeSvg({ value, label }: { value: string; label: string }) {
  const matrix = useMemo(() => encodeQR(value), [value]);
  if (!matrix) return null;
  const quiet = 4;
  const size = matrix.length + quiet * 2;
  const path = matrix.flatMap((row, y) =>
    row.map((dark, x) => dark ? 'M' + (x + quiet) + ',' + (y + quiet) + 'h1v1h-1z' : ''),
  ).join('');
  return (
    <svg role="img" aria-label={label} viewBox={'0 0 ' + size + ' ' + size} shapeRendering="crispEdges"
      width={size * 6} height={size * 6} className="h-auto max-w-full rounded bg-white">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}
