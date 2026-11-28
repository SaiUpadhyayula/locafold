import { useEffect, useRef, useState } from 'react';
import { formatBytes } from '../../../packages/file-utils/src';
import type {
  PdfInspection,
  PdfMergeResult,
  PdfPageSource,
} from '../../../packages/pdf-engine/src';
import { PDF_LIMITS } from '../../../packages/pdf-engine/src/limits';
import type { PdfRequest } from './pdf.worker';
import { PdfPreview } from './PdfPreview';
import { PdfCompressor } from './PdfCompressor';

type SelectedPdf = { file: File; inspection: PdfInspection };
type PdfResponse = {
  id: number;
  type: 'inspected' | 'done' | 'error' | 'progress';
  inspections?: PdfInspection[];
  result?: PdfMergeResult;
  stage?: string;
  message?: string;
};

export function PdfToolkit() {
  const [tool, setTool] = useState<'merge' | 'compress'>('merge');
  return (
    <>
      <div
        className="actions pdf-tool-tabs"
        role="tablist"
        aria-label="PDF tool"
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key))
            return;
          event.preventDefault();
          const next =
            event.key === 'Home'
              ? 'merge'
              : event.key === 'End'
                ? 'compress'
                : tool === 'merge'
                  ? 'compress'
                  : 'merge';
          setTool(next);
          event.currentTarget
            .querySelector<HTMLButtonElement>(`#pdf-tab-${next}`)
            ?.focus();
        }}
      >
        <button
          role="tab"
          id="pdf-tab-merge"
          aria-controls="pdf-tool-content"
          tabIndex={tool === 'merge' ? 0 : -1}
          aria-selected={tool === 'merge'}
          className={tool === 'merge' ? 'primary' : ''}
          onClick={() => setTool('merge')}
        >
          Merge PDFs
        </button>
        <button
          role="tab"
          id="pdf-tab-compress"
          aria-controls="pdf-tool-content"
          tabIndex={tool === 'compress' ? 0 : -1}
          aria-selected={tool === 'compress'}
          className={tool === 'compress' ? 'primary' : ''}
          onClick={() => setTool('compress')}
        >
          Compress PDF
        </button>
      </div>
      <div
        id="pdf-tool-content"
        role="tabpanel"
        aria-labelledby={`pdf-tab-${tool}`}
      >
        {tool === 'merge' ? <PdfMerger /> : <PdfCompressor />}
      </div>
    </>
  );
}

function PdfMerger() {
  const [documents, setDocuments] = useState<SelectedPdf[]>([]);
  const [order, setOrder] = useState<PdfPageSource[]>([]);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<PdfMergeResult>();
  const [url, setUrl] = useState<string>();
  const [previewPage, setPreviewPage] = useState(0);
  const [reviewed, setReviewed] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [dragged, setDragged] = useState<number>();
  const worker = useRef<Worker | null>(null);
  const job = useRef(0);

  useEffect(
    () => () => {
      job.current++;
      worker.current?.terminate();
    },
    [],
  );
  useEffect(() => {
    if (!result) {
      setUrl(undefined);
      return;
    }
    const next = URL.createObjectURL(result.blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [result]);

  function stop() {
    job.current++;
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
  }
  function invalidate() {
    setResult(undefined);
    setReviewed(false);
    setPreviewPage(0);
    setError('');
    setStage('');
  }
  function run(
    request:
      | Omit<Extract<PdfRequest, { operation: 'inspect' }>, 'id'>
      | Omit<Extract<PdfRequest, { operation: 'merge' }>, 'id'>,
  ) {
    stop();
    invalidate();
    const id = job.current;
    try {
      const next = new Worker(new URL('./pdf.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.current = next;
      setBusy(true);
      setStage(
        request.operation === 'inspect'
          ? 'Inspecting PDFs locally…'
          : 'Merging PDFs locally…',
      );
      next.onmessage = ({ data }: MessageEvent<PdfResponse>) => {
        if (data.id !== job.current) return;
        if (data.type === 'progress') {
          setStage(data.stage ?? 'Processing');
          return;
        }
        if (data.type === 'inspected' && data.inspections) {
          const selected = request.files.map((file, index) => ({
            file,
            inspection: data.inspections![index],
          }));
          const pages = selected.flatMap(({ inspection }, file) =>
            inspection.pages.map((_, page) => ({ file, page })),
          );
          if (pages.length > PDF_LIMITS.pages)
            setError('Select up to 200 pages in total.');
          else {
            setDocuments(selected);
            setOrder(pages);
            setStage(
              'Inspection complete. Set the order and review your pages.',
            );
          }
        } else if (data.type === 'done' && data.result) {
          setResult(data.result);
          setStage('Merge complete. Review the output before saving.');
        } else {
          setError(data.message ?? 'PDF processing failed.');
          setStage('');
        }
        next.terminate();
        worker.current = null;
        setBusy(false);
      };
      next.onerror = () => {
        if (id !== job.current) return;
        stop();
        setStage('');
        setError(
          'PDF processing stopped unexpectedly. Try smaller files or a current browser.',
        );
      };
      next.postMessage({ ...request, id });
    } catch {
      stop();
      setStage('');
      setError('Could not start the PDF worker. Try a current browser.');
    }
  }
  function select(files: File[]) {
    if (!files.length) return;
    stop();
    invalidate();
    setDocuments([]);
    setOrder([]);
    setAcknowledged(false);
    if (
      files.length > PDF_LIMITS.files ||
      files.some((file) => !file.size || file.size > PDF_LIMITS.bytes) ||
      files.reduce((sum, file) => sum + file.size, 0) > PDF_LIMITS.totalBytes
    ) {
      setError('Choose up to 20 PDFs, up to 20 MB each and 40 MB in total.');
      return;
    }
    run({ operation: 'inspect', files });
  }
  function movePage(from: number, to: number) {
    if (busy || from === to || to < 0 || to >= order.length) return;
    invalidate();
    const next = [...order];
    const [page] = next.splice(from, 1);
    next.splice(to, 0, page);
    setOrder(next);
  }
  function moveFile(from: number, to: number) {
    invalidate();
    const indices = documents.map((_, index) => index);
    const [oldIndex] = indices.splice(from, 1);
    indices.splice(to, 0, oldIndex);
    setDocuments(indices.map((index) => documents[index]));
    setOrder(
      indices.flatMap((old, file) =>
        order
          .filter((source) => source.file === old)
          .map((source) => ({ ...source, file })),
      ),
    );
  }
  const blockers = [
    ...new Set(documents.flatMap(({ inspection }) => inspection.blockers)),
  ];
  const warnings = [
    ...new Set(documents.flatMap(({ inspection }) => inspection.warnings)),
  ];
  const previewLimited = documents.some(
    ({ inspection }) => inspection.previewLimited,
  );
  const source = order[previewPage];
  const previewBlob = result?.blob ?? (source && documents[source.file]?.file);

  return (
    <>
      <div className="panel-title">
        <div>
          <p className="eyebrow">PDF TOOLKIT</p>
          <h2>Bring your pages together.</h2>
        </div>
        <span className="tag">ON YOUR DEVICE</span>
      </div>
      <p>
        Merge original PDF pages, or open Compress PDF to reduce a document's
        size. Images-to-PDF is planned next.
      </p>
      <div
        className="dropzone"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (!busy) select([...event.dataTransfer.files]);
        }}
      >
        <h3>Choose your PDFs.</h3>
        <p>Drop documents here, then set their order.</p>
        <label className={`file-button ${busy ? 'disabled' : ''}`}>
          Choose PDFs
          <input
            type="file"
            accept="application/pdf,.pdf"
            multiple
            disabled={busy}
            onChange={(event) => {
              select([...(event.target.files ?? [])]);
              event.target.value = '';
            }}
          />
        </label>
        <small>Up to 20 PDFs · 20 MB each · 40 MB / 200 pages total</small>
      </div>
      {documents.length > 0 && (
        <>
          <fieldset className="settings" disabled={busy}>
            <legend>Document order</legend>
            <ol className="pdf-files">
              {documents.map(({ file, inspection }, index) => (
                <li key={`${index}-${file.name}`}>
                  <div>
                    <strong>{file.name}</strong>
                    <small>
                      {inspection.pages.length}{' '}
                      {inspection.pages.length === 1 ? 'page' : 'pages'} ·{' '}
                      {formatBytes(file.size)}
                    </small>
                  </div>
                  <div className="actions">
                    <button
                      disabled={busy || index === 0}
                      aria-label={`Move document ${index + 1} earlier`}
                      onClick={() => moveFile(index, index - 1)}
                    >
                      ↑
                    </button>
                    <button
                      disabled={busy || index === documents.length - 1}
                      aria-label={`Move document ${index + 1} later`}
                      onClick={() => moveFile(index, index + 1)}
                    >
                      ↓
                    </button>
                  </div>
                </li>
              ))}
            </ol>
            <details>
              <summary>Page order ({order.length} pages)</summary>
              <p>
                Drag pages or use the move buttons. Every source page is
                included exactly once.
              </p>
              <ol className="pdf-pages">
                {order.map((source, index) => (
                  <li
                    key={`${source.file}:${source.page}`}
                    draggable={!busy}
                    onDragStart={() => setDragged(index)}
                    onDragEnd={() => setDragged(undefined)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      if (dragged !== undefined) movePage(dragged, index);
                      setDragged(undefined);
                    }}
                  >
                    <span>
                      {documents[source.file].file.name} · page{' '}
                      {source.page + 1}
                    </span>
                    <div className="actions">
                      <button
                        disabled={busy || index === 0}
                        aria-label={`Move page ${index + 1} earlier`}
                        onClick={() => movePage(index, index - 1)}
                      >
                        ↑
                      </button>
                      <button
                        disabled={busy || index === order.length - 1}
                        aria-label={`Move page ${index + 1} later`}
                        onClick={() => movePage(index, index + 1)}
                      >
                        ↓
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
            </details>
          </fieldset>
          {blockers.length > 0 && (
            <div className="error" role="alert">
              <strong>These PDFs need attention before merging.</strong>
              <ul>
                {blockers.map((blocker) => (
                  <li key={blocker}>{blocker}</li>
                ))}
              </ul>
              <p>
                Export a standard, read-only PDF from the original application
                and try again. The originals remain unchanged.
              </p>
            </div>
          )}
          {warnings.length > 0 && (
            <div className="result" aria-label="PDF feature changes">
              <strong>Merge original PDF pages</strong>
              <p>
                Scanned images and page content are copied without rasterizing
                or re-encoding. These document features will change:
              </p>
              <ul>
                {warnings.map((warning) => (
                  <li key={warning}>{warning}</li>
                ))}
              </ul>
              <label>
                <input
                  type="checkbox"
                  checked={acknowledged}
                  disabled={busy}
                  onChange={(event) => {
                    invalidate();
                    setAcknowledged(event.target.checked);
                  }}
                />{' '}
                I understand and accept these PDF feature changes.
              </label>
            </div>
          )}
          {previewLimited && (
            <p className="stage">
              Some images exceed the preview's 24-megapixel limit and may be
              omitted from the preview. They will be copied unchanged into the
              merged PDF. Review the download in your PDF viewer.
            </p>
          )}
          <p>
            <small>
              Merge original PDF pages without converting them to images. Source
              document metadata is not carried into the merged file. Review the
              output in your PDF viewer.
            </small>
          </p>
          <div className="actions">
            <button
              className="primary"
              disabled={
                busy ||
                documents.length < 2 ||
                blockers.length > 0 ||
                (warnings.length > 0 && !acknowledged)
              }
              onClick={() =>
                run({
                  operation: 'merge',
                  files: documents.map(({ file }) => file),
                  order,
                  acknowledgeFeatureChanges: acknowledged,
                })
              }
            >
              Merge PDFs
            </button>
          </div>
          {documents.length < 2 && (
            <small>Choose at least two PDFs to merge.</small>
          )}
        </>
      )}
      <div className="actions">
        {busy && (
          <button
            onClick={() => {
              stop();
              setStage('Cancelled. Temporary processing resources cleared.');
            }}
          >
            Cancel
          </button>
        )}
        {(busy || documents.length > 0 || error) && (
          <button
            className="quiet"
            onClick={() => {
              stop();
              invalidate();
              setDocuments([]);
              setOrder([]);
              setAcknowledged(false);
            }}
          >
            Start over
          </button>
        )}
      </div>
      <p role="status" className="stage">
        {stage}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {result && (
        <div className="result" aria-label="PDF result">
          <h3>Merged PDF ready to review.</h3>
          <p>
            {result.pageCount} pages · {result.blob.size.toLocaleString()} bytes
            ({formatBytes(result.blob.size)})
          </p>
          {url ? (
            <a
              className="primary download"
              href={url}
              download="merged-locafold.pdf"
            >
              Download PDF
            </a>
          ) : (
            <p>Preparing local download…</p>
          )}
          {!reviewed && (
            <p>
              Preview is loading or unavailable. Review the downloaded PDF in
              your PDF viewer.
            </p>
          )}
        </div>
      )}
      {previewBlob && (
        <div className="pdf-review">
          <label htmlFor="pdf-preview-page">
            {result ? 'Output page' : 'Source page'}
          </label>
          <select
            id="pdf-preview-page"
            value={previewPage}
            onChange={(event) => setPreviewPage(Number(event.target.value))}
          >
            {order.map((source, index) => (
              <option key={index} value={index}>
                {result
                  ? `Page ${index + 1}`
                  : `${documents[source.file].file.name} · page ${source.page + 1}`}
              </option>
            ))}
          </select>
          {source && (
            <small>
              {documents[source.file].inspection.pages[
                source.page
              ].width.toFixed(1)}{' '}
              ×{' '}
              {documents[source.file].inspection.pages[
                source.page
              ].height.toFixed(1)}{' '}
              pt · rotation{' '}
              {documents[source.file].inspection.pages[source.page].rotation}°
            </small>
          )}
          <PdfPreview
            blob={previewBlob}
            page={result ? previewPage : source.page}
            onReady={result ? () => setReviewed(true) : undefined}
          />
        </div>
      )}
      <p className="panel-footnote">
        Files stay in temporary memory. Start over or switch toolkits to clear
        them. <a href="/pdf-third-party-notices.txt">PDF software licenses</a>
      </p>
    </>
  );
}
