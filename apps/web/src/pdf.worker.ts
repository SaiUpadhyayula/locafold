/// <reference lib="webworker" />
import {
  inspectPdf,
  mergePdfs,
  compressPdf,
  type PdfCompressionOptions,
  type PdfPageSource,
} from '../../../packages/pdf-engine/src';

export type PdfRequest =
  | { id: number; operation: 'inspect'; files: File[] }
  | {
      id: number;
      operation: 'compress';
      files: File[];
      options: PdfCompressionOptions;
    }
  | {
      id: number;
      operation: 'merge';
      files: File[];
      order: PdfPageSource[];
      acknowledgeFeatureChanges: boolean;
    };

self.onmessage = async ({ data }: MessageEvent<PdfRequest>) => {
  const { id, files } = data;
  try {
    if (data.operation === 'inspect') {
      const inspections = [];
      for (const file of files) {
        inspections.push(
          await inspectPdf(new Uint8Array(await file.arrayBuffer())),
        );
      }
      self.postMessage({ id, type: 'inspected', inspections });
    } else if (data.operation === 'compress') {
      if (files.length !== 1) throw new Error('Choose one PDF to compress.');
      const result = await compressPdf(
        new Uint8Array(await files[0].arrayBuffer()),
        data.options,
        (stage) => self.postMessage({ id, type: 'progress', stage }),
      );
      self.postMessage({ id, type: 'done', result });
    } else {
      const inputs = [];
      for (const file of files)
        inputs.push(new Uint8Array(await file.arrayBuffer()));
      const result = await mergePdfs(
        inputs,
        data.order,
        (stage) => self.postMessage({ id, type: 'progress', stage }),
        { acknowledgeFeatureChanges: data.acknowledgeFeatureChanges },
      );
      self.postMessage({ id, type: 'done', result });
    }
  } catch (error) {
    self.postMessage({
      id,
      type: 'error',
      message:
        error instanceof Error
          ? error.message
          : 'PDF processing failed. Try exporting a new copy.',
    });
  }
};
