import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
} from 'pdf-lib';
import { targetStatus, inspectImage } from '../../file-utils/src';
import { loadPdf } from './document';
import { isSignedDictionary } from './signatures';
import { jpegWithoutExif } from './jpeg';

export interface PdfCompressionOptions {
  target: number;
  level: 'lossless' | 'high' | 'balanced' | 'small';
  allowDownscale: boolean;
  acknowledgeSignatures: boolean;
}

export interface PdfCompressionResult {
  blob: Blob;
  pageCount: number;
  target: ReturnType<typeof targetStatus>;
  originalBytes: number;
  imagesOptimized: number;
  quality?: number;
  imageScale: number;
  unchanged: boolean;
  warnings: string[];
}

const MAX_IMAGE_PIXELS = 12_000_000;
const name = PDFName.of;
const lookup = (document: PDFDocument, dictionary: PDFDict, key: string) =>
  document.context.lookup(dictionary.get(name(key)));

interface SourceImage {
  ref: PDFRef;
  stream: PDFRawStream;
  width: number;
  height: number;
  channels: 1 | 3;
  filter: 'jpeg' | 'flate' | 'raw';
  predictor: number;
}

function inspectCompression(document: PDFDocument) {
  const images: SourceImage[] = [];
  let skipped = 0;
  let signed = false;
  let external = false;
  const visited = new Set<PDFObject>();
  const stack: { value: PDFObject; ref?: PDFRef }[] = [
    { value: document.catalog },
  ];
  while (stack.length) {
    const { value, ref } = stack.pop()!;
    if (visited.has(value)) continue;
    visited.add(value);
    if (value instanceof PDFRef) {
      const resolved = document.context.lookup(value);
      if (resolved) stack.push({ value: resolved, ref: value });
      continue;
    }
    if (value instanceof PDFArray) {
      value.asArray().forEach((child) => stack.push({ value: child }));
      continue;
    }
    const dictionary =
      value instanceof PDFRawStream
        ? value.dict
        : value instanceof PDFDict
          ? value
          : undefined;
    if (!dictionary) continue;
    const get = (key: string) => lookup(document, dictionary, key);
    if (isSignedDictionary(document, dictionary)) signed = true;
    if (value instanceof PDFRawStream && get('F')) external = true;
    if (value instanceof PDFRawStream && get('Subtype') === name('Image')) {
      const width = get('Width');
      const height = get('Height');
      const color = get('ColorSpace');
      const bits = get('BitsPerComponent');
      let filter = get('Filter');
      if (filter instanceof PDFArray && filter.size() === 1)
        filter = document.context.lookup(filter.get(0));
      let parameters = get('DecodeParms');
      if (parameters instanceof PDFArray && parameters.size() === 1)
        parameters = document.context.lookup(parameters.get(0));
      const predictor =
        parameters instanceof PDFDict
          ? lookup(document, parameters, 'Predictor')
          : undefined;
      const prediction =
        predictor instanceof PDFNumber ? predictor.asNumber() : 1;
      const channels = color === name('DeviceRGB') ? 3 : 1;
      const parametersSafe =
        !parameters ||
        (parameters instanceof PDFDict &&
          parameters
            .keys()
            .every((key) =>
              ['Predictor', 'Colors', 'Columns', 'BitsPerComponent'].includes(
                key.decodeText(),
              ),
            ) &&
          ['Colors', 'Columns', 'BitsPerComponent'].every((key) => {
            const parameter = lookup(document, parameters as PDFDict, key);
            const expected =
              key === 'Colors'
                ? channels
                : key === 'Columns' && width instanceof PDFNumber
                  ? width.asNumber()
                  : 8;
            return (
              (parameter === undefined &&
                (prediction === 1 ||
                  (key === 'BitsPerComponent' ? 8 : 1) === expected)) ||
              (parameter instanceof PDFNumber &&
                parameter.asNumber() === expected)
            );
          }));
      if (
        ref &&
        width instanceof PDFNumber &&
        height instanceof PDFNumber &&
        Number.isSafeInteger(width.asNumber()) &&
        Number.isSafeInteger(height.asNumber()) &&
        width.asNumber() > 0 &&
        height.asNumber() > 0 &&
        width.asNumber() <= 10_000 &&
        height.asNumber() <= 10_000 &&
        width.asNumber() * height.asNumber() <= MAX_IMAGE_PIXELS &&
        (color === name('DeviceRGB') || color === name('DeviceGray')) &&
        bits instanceof PDFNumber &&
        bits.asNumber() === 8 &&
        !get('SMask') &&
        !get('Mask') &&
        !get('Decode') &&
        (!get('ImageMask') || get('ImageMask') === PDFBool.False) &&
        parametersSafe &&
        [1, 10, 11, 12, 13, 14, 15].includes(prediction) &&
        (filter === undefined ||
          filter === name('FlateDecode') ||
          (filter === name('DCTDecode') && !parameters))
      ) {
        images.push({
          ref,
          stream: value,
          width: width.asNumber(),
          height: height.asNumber(),
          channels,
          filter:
            filter === name('DCTDecode') ? 'jpeg' : filter ? 'flate' : 'raw',
          predictor: prediction,
        });
      } else skipped++;
    }
    for (const [, child] of dictionary.entries()) stack.push({ value: child });
  }
  return { images, skipped, signed, external };
}

async function inflateBounded(bytes: Uint8Array, expected: number) {
  const reader = new Blob([Uint8Array.from(bytes).buffer])
    .stream()
    .pipeThrough(new DecompressionStream('deflate'))
    .getReader();
  const output = new Uint8Array(expected);
  let offset = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.length > expected)
        throw new Error('Image decoding exceeded its declared dimensions.');
      output.set(value, offset);
      offset += value.length;
    }
    if (offset !== expected)
      throw new Error('Image data does not match its declared dimensions.');
    return output;
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function undoPrediction(bytes: Uint8Array, image: SourceImage) {
  if (image.predictor === 1) return bytes;
  const rowBytes = image.width * image.channels;
  const output = new Uint8Array(rowBytes * image.height);
  for (let row = 0; row < image.height; row++) {
    const filter = bytes[row * (rowBytes + 1)];
    if (filter > 4) throw new Error('Unsupported image row filter.');
    for (let column = 0; column < rowBytes; column++) {
      const index = row * rowBytes + column;
      const left =
        column >= image.channels ? output[index - image.channels] : 0;
      const above = row > 0 ? output[index - rowBytes] : 0;
      const upperLeft =
        row > 0 && column >= image.channels
          ? output[index - rowBytes - image.channels]
          : 0;
      let predicted =
        filter === 1
          ? left
          : filter === 2
            ? above
            : filter === 3
              ? Math.floor((left + above) / 2)
              : 0;
      if (filter === 4) {
        const prediction = left + above - upperLeft;
        const leftDistance = Math.abs(prediction - left);
        const aboveDistance = Math.abs(prediction - above);
        const upperLeftDistance = Math.abs(prediction - upperLeft);
        predicted =
          leftDistance <= aboveDistance && leftDistance <= upperLeftDistance
            ? left
            : aboveDistance <= upperLeftDistance
              ? above
              : upperLeft;
      }
      output[index] = bytes[row * (rowBytes + 1) + column + 1] + predicted;
    }
  }
  return output;
}

async function encodeImage(
  image: SourceImage,
  quality: number,
  imageScale: number,
) {
  const width = Math.max(1, Math.round(image.width * imageScale));
  const height = Math.max(1, Math.round(image.height * imageScale));
  let bitmap: ImageBitmap | undefined;
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('A worker canvas is unavailable.');
  try {
    if (image.filter === 'jpeg') {
      const bytes = jpegWithoutExif(image.stream.getContents());
      const details = inspectImage(bytes);
      if (details.width !== image.width || details.height !== image.height)
        throw new Error('JPEG dimensions do not match the PDF image.');
      bitmap = await createImageBitmap(
        new Blob([Uint8Array.from(bytes).buffer], { type: 'image/jpeg' }),
        { imageOrientation: 'none', colorSpaceConversion: 'none' },
      );
      if (bitmap.width !== image.width || bitmap.height !== image.height)
        throw new Error('The JPEG decoder changed image dimensions.');
    } else {
      const expected =
        image.width * image.height * image.channels +
        (image.predictor === 1 ? 0 : image.height);
      const raw =
        image.filter === 'flate'
          ? await inflateBounded(image.stream.getContents(), expected)
          : image.stream.getContents();
      if (raw.length !== expected)
        throw new Error('Image dimensions do not match the pixel data.');
      const pixels = undoPrediction(raw, image);
      const rgba = new Uint8ClampedArray(image.width * image.height * 4);
      for (let index = 0; index < image.width * image.height; index++) {
        const source = index * image.channels;
        rgba[index * 4] = pixels[source];
        rgba[index * 4 + 1] = pixels[source + (image.channels === 3 ? 1 : 0)];
        rgba[index * 4 + 2] = pixels[source + (image.channels === 3 ? 2 : 0)];
        rgba[index * 4 + 3] = 255;
      }
      bitmap = await createImageBitmap(
        new ImageData(rgba, image.width, image.height),
      );
    }
    context.drawImage(bitmap, 0, 0, width, height);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const encoded = inspectImage(bytes);
    if (
      blob.type !== 'image/jpeg' ||
      encoded.mime !== 'image/jpeg' ||
      encoded.width !== width ||
      encoded.height !== height
    )
      throw new Error('JPEG encoding is unavailable.');
    return { bytes, width, height };
  } finally {
    bitmap?.close();
    canvas.width = 1;
    canvas.height = 1;
  }
}

function structure(document: PDFDocument) {
  return JSON.stringify({
    catalog: document.catalog.toString(),
    pages: document.getPages().map((page) => ({
      media: page.getMediaBox(),
      crop: page.getCropBox(),
      bleed: page.getBleedBox(),
      trim: page.getTrimBox(),
      art: page.getArtBox(),
      rotation: page.getRotation(),
    })),
  });
}

export async function compressPdf(
  input: Uint8Array,
  options: PdfCompressionOptions,
  progress: (stage: string) => void = () => {},
): Promise<PdfCompressionResult> {
  if (!Number.isSafeInteger(options.target) || options.target <= 0)
    throw new Error('Enter a positive target size in decimal bytes.');
  if (!['lossless', 'high', 'balanced', 'small'].includes(options.level))
    throw new Error('Choose a supported compression level.');
  if (options.level === 'lossless' && options.allowDownscale)
    throw new Error('Lossless compression cannot downscale images.');
  const document = await loadPdf(input);
  const originalStructure = structure(document);
  const inspection = inspectCompression(document);
  const warnings: string[] = [];
  let best = {
    bytes: Uint8Array.from(input),
    imagesOptimized: 0,
    quality: undefined as number | undefined,
    imageScale: 1,
  };
  const result = (): PdfCompressionResult => {
    const unchanged =
      best.bytes.length === input.length &&
      best.bytes.every((value, index) => value === input[index]);
    const notices = [...warnings];
    if (!unchanged && inspection.signed)
      notices.push(
        'Existing digital signatures are invalidated by a rewritten PDF. Signature authenticity is not checked.',
      );
    if (best.imagesOptimized > 0)
      notices.push(
        'Embedded images were recompressed as JPEG. Review small text and fine details before saving.',
      );
    return {
      blob: new Blob([best.bytes.buffer], { type: 'application/pdf' }),
      pageCount: document.getPageCount(),
      target: targetStatus(best.bytes.length, options.target),
      originalBytes: input.length,
      imagesOptimized: best.imagesOptimized,
      quality: best.quality,
      imageScale: best.imageScale,
      unchanged,
      warnings: notices,
    };
  };
  if (input.length < options.target) {
    warnings.push(
      'The original PDF is already below the target and was kept unchanged.',
    );
    return result();
  }
  if (inspection.signed && options.acknowledgeSignatures !== true) {
    warnings.push(
      'The original signed PDF was kept unchanged. Rewriting it would invalidate its digital signatures.',
    );
    return result();
  }
  if (inspection.external) {
    warnings.push(
      'External file streams are unsupported. The original PDF was kept unchanged.',
    );
    return result();
  }
  if (inspection.skipped)
    warnings.push(
      'Some images use unsupported color, masks, codecs, or exceed the 12-megapixel processing limit; those images are kept unchanged.',
    );
  const consider = async (
    quality: number | undefined,
    imageScale: number,
    imagesOptimized: number,
  ) => {
    const bytes = await document.save({
      useObjectStreams: true,
      updateFieldAppearances: false,
    });
    if (bytes.length >= best.bytes.length) return false;
    const reopened = await PDFDocument.load(bytes, {
      updateMetadata: false,
      throwOnInvalidObject: true,
    });
    if (structure(reopened) !== originalStructure)
      throw new Error(
        'PDF structure verification failed. The original file remains unchanged.',
      );
    best = {
      bytes: Uint8Array.from(bytes),
      quality,
      imageScale,
      imagesOptimized,
    };
    return bytes.length < options.target;
  };
  progress('Trying lossless PDF compaction');
  if ((await consider(undefined, 1, 0)) || options.level === 'lossless')
    return result();
  if (!inspection.images.length) {
    warnings.push(
      'No supported embedded scan images were found. Lossless PDF compaction is the only available reduction for this document.',
    );
    return result();
  }
  if (
    typeof OffscreenCanvas === 'undefined' ||
    typeof createImageBitmap === 'undefined'
  )
    throw new Error(
      'This browser cannot compress PDF images in a worker. Choose lossless compression or try a current browser.',
    );
  const floor =
    options.level === 'high' ? 0.75 : options.level === 'balanced' ? 0.55 : 0.4;
  let failedImages = false;
  for (const imageScale of options.allowDownscale ? [1, 0.75, 0.5] : [1]) {
    for (const quality of [0.9, (0.9 + floor) / 2, floor]) {
      let imagesOptimized = 0;
      for (const [index, image] of inspection.images.entries()) {
        progress(
          `Compressing scan image ${index + 1} of ${inspection.images.length} · ${Math.round(quality * 100)}% quality · ${Math.round(imageScale * 100)}% dimensions`,
        );
        document.context.assign(image.ref, image.stream);
        try {
          const encoded = await encodeImage(image, quality, imageScale);
          if (encoded.bytes.length >= image.stream.getContentsSize()) continue;
          const dictionary = image.stream.dict.clone(document.context);
          dictionary.set(name('Filter'), name('DCTDecode'));
          dictionary.delete(name('DecodeParms'));
          dictionary.set(name('ColorSpace'), name('DeviceRGB'));
          dictionary.set(name('BitsPerComponent'), PDFNumber.of(8));
          dictionary.set(name('Width'), PDFNumber.of(encoded.width));
          dictionary.set(name('Height'), PDFNumber.of(encoded.height));
          dictionary.set(name('Length'), PDFNumber.of(encoded.bytes.length));
          document.context.assign(
            image.ref,
            PDFRawStream.of(dictionary, encoded.bytes),
          );
          imagesOptimized++;
        } catch {
          failedImages = true;
        }
      }
      if (
        await consider(
          imagesOptimized ? quality : undefined,
          imageScale,
          imagesOptimized,
        )
      ) {
        if (failedImages)
          warnings.push(
            'Some images could not be safely decoded and were kept unchanged.',
          );
        return result();
      }
    }
  }
  if (failedImages)
    warnings.push(
      'Some images could not be safely decoded and were kept unchanged.',
    );
  return result();
}
