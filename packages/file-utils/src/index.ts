export type ImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export const LIMITS = {
  bytes: 20_000_000,
  pixels: 24_000_000,
  edge: 10_000,
} as const;

export function parseTarget(value: string): number | undefined {
  if (!value.trim()) return undefined;
  const kb = Number(value);
  const bytes = Math.round(kb * 1000);
  if (
    !Number.isFinite(kb) ||
    kb <= 0 ||
    !Number.isSafeInteger(bytes) ||
    bytes < 1
  ) {
    throw new Error('Enter a positive maximum size in decimal KB.');
  }
  return bytes;
}

export function targetStatus(size: number, target?: number) {
  return target === undefined
    ? 'not-requested'
    : size < target
      ? 'met'
      : 'not-met';
}

export function formatBytes(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`;
  return bytes < 1_000_000
    ? `${(bytes / 1000).toFixed(1)} KB`
    : `${(bytes / 1_000_000).toFixed(2)} MB`;
}

export function detectImage(bytes: Uint8Array): ImageMime {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v))
    return 'image/png';
  const ascii = (start: number, length: number) =>
    String.fromCharCode(...bytes.slice(start, start + length));
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP') return 'image/webp';
  throw new Error(
    'Choose a JPEG, PNG or WebP image. Other formats are not supported yet.',
  );
}

export function checkDimensions(width: number, height: number) {
  if (
    ![width, height].every((n) => Number.isInteger(n) && n > 0) ||
    width > LIMITS.edge ||
    height > LIMITS.edge ||
    width * height > LIMITS.pixels
  ) {
    throw new Error(
      'Use dimensions up to 10,000 pixels per side and 24 megapixels in total.',
    );
  }
}

// Read dimensions before allocating a decoded bitmap. Reject unknown headers conservatively.
export function inspectImage(bytes: Uint8Array): {
  mime: ImageMime;
  width: number;
  height: number;
} {
  const mime = detectImage(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  if (mime === 'image/png' && bytes.length >= 24) {
    width = view.getUint32(16);
    height = view.getUint32(20);
    let offset = 8;
    while (offset + 12 <= bytes.length) {
      const length = view.getUint32(offset);
      if (
        String.fromCharCode(...bytes.slice(offset + 4, offset + 8)) === 'acTL'
      )
        throw new Error('Animated PNG is not supported. Choose a still image.');
      offset += length + 12;
    }
  } else if (mime === 'image/jpeg') {
    let offset = 2;
    while (offset + 4 <= bytes.length) {
      if (bytes[offset] !== 0xff) break;
      const marker = bytes[offset + 1];
      if (marker === 0xda || marker === 0xd9) break;
      const length = view.getUint16(offset + 2);
      if (length < 2 || offset + 2 + length > bytes.length) break;
      if (
        [
          0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd,
          0xce, 0xcf,
        ].includes(marker) &&
        length >= 7
      ) {
        height = view.getUint16(offset + 5);
        width = view.getUint16(offset + 7);
        break;
      }
      offset += length + 2;
    }
  } else if (mime === 'image/webp' && bytes.length >= 30) {
    const kind = String.fromCharCode(...bytes.slice(12, 16));
    if (kind === 'VP8X') {
      if (bytes[20] & 2)
        throw new Error(
          'Animated WebP is not supported. Choose a still image.',
        );
      width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
      height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
    } else if (kind === 'VP8 ') {
      width = view.getUint16(26, true) & 0x3fff;
      height = view.getUint16(28, true) & 0x3fff;
    } else if (kind === 'VP8L') {
      const bits = view.getUint32(21, true);
      width = (bits & 0x3fff) + 1;
      height = ((bits >>> 14) & 0x3fff) + 1;
    }
  }
  checkDimensions(width, height);
  return { mime, width, height };
}

export function physicalPixels(mm: number, dpi: number) {
  if (
    !Number.isFinite(mm) ||
    !Number.isFinite(dpi) ||
    mm <= 0 ||
    dpi < 1 ||
    dpi > 2400
  )
    throw new Error('Enter positive dimensions and a DPI from 1 to 2400.');
  return Math.round((mm / 25.4) * dpi);
}
