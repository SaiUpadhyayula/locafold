import {
  checkDimensions,
  detectImage,
  inspectImage,
  LIMITS,
  targetStatus,
  type ImageMime,
} from '../../file-utils/src';

export interface ImageOptions {
  mime: ImageMime;
  width: number;
  height: number;
  fit: 'contain' | 'cover' | 'stretch';
  rotation: 0 | 90 | 180 | 270;
  flipX: boolean;
  flipY: boolean;
  background: string;
  quality: number;
  target?: number;
  allowDownscale: boolean;
  crop: { x: number; y: number; width: number; height: number };
}

export interface ImageResult {
  blob: Blob;
  width: number;
  height: number;
  quality: number;
  target: ReturnType<typeof targetStatus>;
  warnings: string[];
}

export async function transformImage(
  file: File,
  options: ImageOptions,
  progress: (message: string) => void,
): Promise<ImageResult> {
  if (!file.size || file.size > LIMITS.bytes)
    throw new Error('Choose an image smaller than 20 MB.');
  const bytes = new Uint8Array(await file.arrayBuffer());
  inspectImage(bytes);
  checkDimensions(options.width, options.height);
  const crop = options.crop;
  if (
    ![crop.x, crop.y, crop.width, crop.height].every(Number.isFinite) ||
    crop.x < 0 ||
    crop.y < 0 ||
    crop.width <= 0 ||
    crop.height <= 0 ||
    crop.x + crop.width > 100 ||
    crop.y + crop.height > 100
  )
    throw new Error('Keep the crop rectangle within 0–100% of the image.');
  if (!/^#[0-9a-f]{6}$/i.test(options.background))
    throw new Error('Choose a valid background color.');
  if (
    !Number.isFinite(options.quality) ||
    options.quality < 0.35 ||
    options.quality > 1
  )
    throw new Error('Choose quality from 35% to 100%.');
  if (
    options.target !== undefined &&
    (!Number.isSafeInteger(options.target) || options.target <= 0)
  )
    throw new Error('Choose a positive byte target.');
  if (
    typeof OffscreenCanvas === 'undefined' ||
    typeof createImageBitmap === 'undefined'
  )
    throw new Error(
      'This browser does not support image processing in workers. Try current Chrome, Firefox, Edge or Safari.',
    );
  progress('Decoding image');
  const bitmap = await createImageBitmap(
    new Blob([bytes], { type: detectImage(bytes) }),
    { imageOrientation: 'from-image' },
  );
  try {
    checkDimensions(bitmap.width, bitmap.height);
    const swapped = options.rotation === 90 || options.rotation === 270;
    const oriented = new OffscreenCanvas(
      swapped ? bitmap.height : bitmap.width,
      swapped ? bitmap.width : bitmap.height,
    );
    const ctx = oriented.getContext('2d');
    if (!ctx) throw new Error('Could not create an image canvas.');
    ctx.translate(oriented.width / 2, oriented.height / 2);
    ctx.scale(options.flipX ? -1 : 1, options.flipY ? -1 : 1);
    ctx.rotate((options.rotation * Math.PI) / 180);
    ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
    bitmap.close();
    const sx = (oriented.width * crop.x) / 100;
    const sy = (oriented.height * crop.y) / 100;
    const sw = (oriented.width * crop.width) / 100;
    const sh = (oriented.height * crop.height) / 100;
    const warnings = [
      'Print-density metadata is not set to a custom DPI in this version. Incidental source metadata is not copied.',
    ];
    if (
      options.fit === 'cover' ||
      crop.x ||
      crop.y ||
      crop.width < 100 ||
      crop.height < 100
    )
      warnings.push(
        'The selected crop or fill setting removes content outside the output area. Check the preview.',
      );
    let best: ImageResult | undefined;
    let feasible: ImageResult | undefined;
    const scales =
      options.allowDownscale && options.target
        ? [1, 0.85, 0.7, 0.55, 0.4]
        : [1];
    for (const scale of scales) {
      const width = Math.max(1, Math.round(options.width * scale));
      const height = Math.max(1, Math.round(options.height * scale));
      const canvas = new OffscreenCanvas(width, height);
      const out = canvas.getContext('2d');
      if (!out) throw new Error('Could not create the output canvas.');
      if (options.mime === 'image/jpeg') {
        out.fillStyle = options.background;
        out.fillRect(0, 0, width, height);
      }
      const ratio =
        options.fit === 'cover'
          ? Math.max(width / sw, height / sh)
          : Math.min(width / sw, height / sh);
      const dw = options.fit === 'stretch' ? width : sw * ratio;
      const dh = options.fit === 'stretch' ? height : sh * ratio;
      out.imageSmoothingQuality = 'high';
      out.drawImage(
        oriented,
        sx,
        sy,
        sw,
        sh,
        (width - dw) / 2,
        (height - dh) / 2,
        dw,
        dh,
      );
      // A bounded descending search keeps the best measured quality at the highest feasible resolution.
      const qualities =
        options.target && options.mime !== 'image/png'
          ? Array.from(
              new Set(
                [options.quality, 0.85, 0.75, 0.65, 0.55, 0.45, 0.35].filter(
                  (q) => q <= options.quality,
                ),
              ),
            )
          : [options.quality];
      for (const quality of qualities) {
        progress(
          `Encoding ${width} × ${height} at ${Math.round(quality * 100)}% quality`,
        );
        const blob = await canvas.convertToBlob({
          type: options.mime,
          quality,
        });
        if (
          blob.type !== options.mime ||
          detectImage(new Uint8Array(await blob.slice(0, 16).arrayBuffer())) !==
            options.mime
        )
          throw new Error(
            'This browser cannot export the selected format. Choose PNG or JPEG.',
          );
        const result: ImageResult = {
          blob,
          width,
          height,
          quality,
          target: targetStatus(blob.size, options.target),
          warnings,
        };
        if (!best || blob.size < best.blob.size) best = result;
        if (result.target !== 'not-met') {
          feasible = result;
          break;
        }
      }
      canvas.width = canvas.height = 1;
      if (feasible) break;
    }
    oriented.width = oriented.height = 1;
    const result = feasible ?? best;
    if (!result) throw new Error('The browser could not encode this image.');
    if (result.width !== options.width || result.height !== options.height)
      result.warnings.push(
        'Dimensions were reduced with your permission to approach the size target.',
      );
    if (result.target === 'not-met')
      result.warnings.push(
        'Target not met. Try a larger maximum, allow downscaling, or select a lossy format.',
      );
    return result;
  } finally {
    bitmap.close();
  }
}
