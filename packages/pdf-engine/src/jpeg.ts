// PDF page operators position image samples. EXIF orientation must not rotate
// those samples a second time when a browser decodes an embedded JPEG.
export function jpegWithoutExif(bytes: Uint8Array) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8)
    throw new Error('Invalid JPEG image.');
  const pieces = [bytes.subarray(0, 2)];
  let offset = 2;
  while (offset + 1 < bytes.length) {
    if (bytes[offset] !== 0xff) throw new Error('Invalid JPEG marker.');
    const marker = bytes[offset + 1];
    if (marker === 0xda || marker === 0xd9) {
      pieces.push(bytes.subarray(offset));
      break;
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      pieces.push(bytes.subarray(offset, offset + 2));
      offset += 2;
      continue;
    }
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2 || offset + 2 + length > bytes.length)
      throw new Error('Invalid JPEG segment.');
    const exif =
      marker === 0xe1 &&
      String.fromCharCode(...bytes.subarray(offset + 4, offset + 10)) ===
        'Exif\0\0';
    if (!exif) pieces.push(bytes.subarray(offset, offset + length + 2));
    offset += length + 2;
  }
  const output = new Uint8Array(
    pieces.reduce((size, piece) => size + piece.length, 0),
  );
  let position = 0;
  for (const piece of pieces) {
    output.set(piece, position);
    position += piece.length;
  }
  return output;
}
