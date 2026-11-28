/// <reference lib="webworker" />
import {
  transformImage,
  type ImageOptions,
} from '../../../packages/image-engine/src';

self.onmessage = async (
  event: MessageEvent<{ id: number; file: File; options: ImageOptions }>,
) => {
  const { id, file, options } = event.data;
  try {
    const result = await transformImage(file, options, (stage) =>
      self.postMessage({ id, type: 'progress', stage }),
    );
    self.postMessage({ id, type: 'done', result });
  } catch (error) {
    self.postMessage({
      id,
      type: 'error',
      message:
        error instanceof Error
          ? error.message
          : 'Processing failed. Try a smaller image.',
    });
  }
};
