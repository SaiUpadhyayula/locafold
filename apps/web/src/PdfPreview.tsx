import { useEffect, useRef, useState } from 'react';
import {
  getDocument,
  PDFWorker,
  type RenderTask,
  type PDFDocumentLoadingTask,
} from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

const resources = import.meta.glob<string>(
  '../../../node_modules/pdfjs-dist/{cmaps,standard_fonts,wasm}/*.{bcmap,pfb,ttf,wasm}',
  { eager: true, query: '?url&no-inline', import: 'default' },
);

// Resolve only bundled assets; document-provided resource paths are never fetched.
class LocalPdfAssets {
  async fetch({ kind, filename }: { kind: string; filename: string }) {
    const directory = {
      cMapUrl: 'cmaps',
      standardFontDataUrl: 'standard_fonts',
      wasmUrl: 'wasm',
    }[kind];
    const url =
      resources[`../../../node_modules/pdfjs-dist/${directory}/${filename}`];
    if (!url) throw new Error('This PDF needs an unsupported rendering asset.');
    const response = await fetch(url);
    if (!response.ok) throw new Error('A local preview asset is unavailable.');
    return new Uint8Array(await response.arrayBuffer());
  }
}

export function PdfPreview({
  blob,
  page,
  onReady,
}: {
  blob: Blob;
  page: number;
  onReady?: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const ready = useRef(onReady);
  ready.current = onReady;
  const [status, setStatus] = useState('Preparing local preview…');
  useEffect(() => {
    let active = true;
    let task: RenderTask | undefined;
    const port = new Worker(workerUrl, { type: 'module' });
    const worker = PDFWorker.create({ port });
    let loading: PDFDocumentLoadingTask | undefined;
    let released = false;
    function release() {
      if (released) return;
      released = true;
      task?.cancel();
      void (loading?.destroy() ?? Promise.resolve())
        .catch(() => {})
        .finally(() => {
          worker.destroy();
          port.terminate();
        });
    }
    setStatus('Preparing local preview…');
    void (async () => {
      try {
        const data = new Uint8Array(await blob.arrayBuffer());
        if (!active) return;
        loading = getDocument({
          data,
          worker,
          disableWorkerRendering: true,
          disableFontFace: true,
          useSystemFonts: false,
          useWorkerFetch: false,
          wasmUrl: new URL('/assets/', location.href).href,
          BinaryDataFactory: LocalPdfAssets,
          maxImageSize: 24_000_000,
          canvasMaxAreaInBytes: 16_000_000,
          stopAtErrors: true,
          verbosity: 0,
        });
        const document = await loading.promise;
        const pdfPage = await document.getPage(page + 1);
        if (!active || !canvas.current) return;
        const original = pdfPage.getViewport({ scale: 1 });
        const scale = Math.min(
          1.5,
          900 / original.width,
          1200 / original.height,
        );
        const viewport = pdfPage.getViewport({ scale });
        canvas.current.width = Math.ceil(viewport.width);
        canvas.current.height = Math.ceil(viewport.height);
        task = pdfPage.render({
          canvas: canvas.current,
          viewport,
          annotationMode: 1,
        });
        await task.promise;
        if (active) {
          setStatus('Preview ready. Review each page before saving.');
          ready.current?.();
        }
      } catch {
        if (active)
          setStatus(
            'Preview unavailable. Try exporting this PDF again from its original application.',
          );
      } finally {
        release();
      }
    })();
    return () => {
      active = false;
      release();
    };
  }, [blob, page]);
  return (
    <figure className="pdf-preview">
      <figcaption>{status}</figcaption>
      <canvas
        ref={canvas}
        role="img"
        aria-label={`PDF page ${page + 1} preview`}
      />
    </figure>
  );
}
