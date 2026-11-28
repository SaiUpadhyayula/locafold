import { useEffect, useRef, useState } from 'react';
import { formatBytes, parseTarget } from '../../../packages/file-utils/src';
import { PDF_LIMITS } from '../../../packages/pdf-engine/src/limits';
import type {
  PdfCompressionOptions,
  PdfCompressionResult,
  PdfInspection,
} from '../../../packages/pdf-engine/src';
import type { PdfRequest } from './pdf.worker';
import { PdfPreview } from './PdfPreview';

type CompressionRequest =
  | Omit<Extract<PdfRequest, { operation: 'inspect' }>, 'id'>
  | Omit<Extract<PdfRequest, { operation: 'compress' }>, 'id'>;

export function PdfCompressor() {
  const [file, setFile] = useState<File>();
  const [inspection, setInspection] = useState<PdfInspection>();
  const [target, setTarget] = useState('300');
  const [level, setLevel] =
    useState<PdfCompressionOptions['level']>('balanced');
  const [downscale, setDownscale] = useState(false);
  const [signatures, setSignatures] = useState(false);
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<PdfCompressionResult>();
  const [url, setUrl] = useState<string>();
  const [page, setPage] = useState(0);
  const [preview, setPreview] = useState<'original' | 'output'>('original');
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
    setPreview('original');
    setError('');
    setStage('');
  }
  function run(request: CompressionRequest) {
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
          ? 'Inspecting PDF locally…'
          : 'Compressing PDF locally…',
      );
      next.onmessage = ({
        data,
      }: MessageEvent<{
        id: number;
        type: string;
        stage?: string;
        message?: string;
        inspections?: PdfInspection[];
        result?: PdfCompressionResult;
      }>) => {
        if (data.id !== job.current) return;
        if (data.type === 'progress') {
          setStage(data.stage ?? 'Compressing');
          return;
        }
        if (data.type === 'inspected' && data.inspections?.[0]) {
          setFile(request.files[0]);
          setInspection(data.inspections[0]);
          setStage('Ready to configure compression.');
        } else if (data.type === 'done' && data.result) {
          setResult(data.result);
          setPage(0);
          setPreview('output');
          setStage('Compression complete. Review the output before saving.');
        } else {
          setError(data.message ?? 'PDF processing failed.');
          setStage('');
        }
        next.terminate();
        worker.current = null;
        setBusy(false);
      };
      next.onerror = () => {
        if (id === job.current) {
          stop();
          setStage('');
          setError(
            'PDF processing stopped unexpectedly. Try lossless compression, a smaller PDF, or a current browser.',
          );
        }
      };
      next.postMessage({ ...request, id });
    } catch {
      stop();
      setStage('');
      setError('Could not start the PDF worker. Try a current browser.');
    }
  }
  function select(next?: File) {
    if (!next) return;
    stop();
    invalidate();
    setFile(undefined);
    setInspection(undefined);
    setSignatures(false);
    setPage(0);
    if (!next.size || next.size > PDF_LIMITS.bytes) {
      setError('Choose a PDF up to 20 MB.');
      return;
    }
    run({ operation: 'inspect', files: [next] });
  }
  function compress() {
    if (!file) return;
    invalidate();
    try {
      const bytes = parseTarget(target);
      if (bytes === undefined)
        throw new Error('Enter a positive maximum size in decimal KB.');
      run({
        operation: 'compress',
        files: [file],
        options: {
          target: bytes,
          level,
          allowDownscale: downscale,
          acknowledgeSignatures: signatures,
        },
      });
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'Enter a valid target size.',
      );
    }
  }
  function reset() {
    stop();
    invalidate();
    setFile(undefined);
    setInspection(undefined);
    setSignatures(false);
    setPage(0);
  }
  const blob = result && preview === 'output' ? result.blob : file;
  return (
    <>
      <div className="panel-title">
        <div>
          <p className="eyebrow">PDF COMPRESSION</p>
          <h2>A smaller PDF. The same pages.</h2>
        </div>
        <span className="tag">ON YOUR DEVICE</span>
      </div>
      <p>
        Reduce supported embedded scan images while keeping PDF text, links,
        forms and page structure. Pages are never converted into images.
      </p>
      <div
        className="dropzone"
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          if (!busy) {
            if (event.dataTransfer.files.length > 1)
              setError('Choose one PDF to compress.');
            else select(event.dataTransfer.files[0]);
          }
        }}
      >
        <h3>{file ? file.name : 'Choose a PDF to make smaller.'}</h3>
        {file && (
          <p>
            {formatBytes(file.size)} · {inspection?.pages.length}{' '}
            {inspection?.pages.length === 1 ? 'page' : 'pages'} · Original stays
            unchanged
          </p>
        )}
        <label className={`file-button ${busy ? 'disabled' : ''}`}>
          Choose PDF to compress
          <input
            type="file"
            accept="application/pdf,.pdf"
            disabled={busy}
            onChange={(event) => {
              select(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </label>
        <small>Up to 20 MB / 200 pages · No uploads</small>
      </div>
      {file && (
        <>
          <fieldset className="settings" disabled={busy}>
            <legend>Compression settings</legend>
            <p>Target size presets (decimal KB)</p>
            <div className="actions">
              {[100, 300, 500, 1000].map((kb) => (
                <button
                  key={kb}
                  aria-pressed={target === String(kb)}
                  onClick={() => {
                    invalidate();
                    setTarget(String(kb));
                  }}
                >
                  {kb === 1000 ? '1 MB' : `${kb} KB`}
                </button>
              ))}
            </div>
            <div className="form-grid pdf-compression-settings">
              <label>
                Maximum PDF size (KB)
                <input
                  type="number"
                  min="0.001"
                  step="any"
                  value={target}
                  onChange={(event) => {
                    invalidate();
                    setTarget(event.target.value);
                  }}
                />
                <small>
                  1 KB = 1,000 bytes. Success requires a result strictly below
                  the target.
                </small>
              </label>
              <label>
                Compression level
                <select
                  value={level}
                  onChange={(event) => {
                    invalidate();
                    const next = event.target
                      .value as PdfCompressionOptions['level'];
                    setLevel(next);
                    if (next === 'lossless') setDownscale(false);
                  }}
                >
                  <option value="lossless">
                    Lossless · keep image quality
                  </option>
                  <option value="high">High quality · 75% encoder floor</option>
                  <option value="balanced">Balanced · 55% encoder floor</option>
                  <option value="small">
                    Smaller file · 40% encoder floor
                  </option>
                </select>
                <small>
                  Image quality percentages guide the encoder; review fine text
                  in the preview. Some PDF image formats cannot yet be
                  recompressed.
                </small>
              </label>
            </div>
            <div className="checks">
              <label>
                <input
                  type="checkbox"
                  disabled={level === 'lossless' || busy}
                  checked={downscale}
                  onChange={(event) => {
                    invalidate();
                    setDownscale(event.target.checked);
                  }}
                />{' '}
                Allow smaller embedded image dimensions
              </label>
              <small>
                Tries 75% and 50% image dimensions only if needed. Physical page
                sizes stay unchanged.
              </small>
              {inspection?.hasSignatures && (
                <>
                  <p>
                    This PDF contains digital signature structures. Keeping the
                    original bytes preserves them; rewriting the PDF invalidates
                    them. Authenticity is not checked.
                  </p>
                  <label>
                    <input
                      type="checkbox"
                      checked={signatures}
                      onChange={(event) => {
                        invalidate();
                        setSignatures(event.target.checked);
                      }}
                    />{' '}
                    Allow rewriting this signed PDF and invalidating its
                    signatures
                  </label>
                </>
              )}
            </div>
          </fieldset>
          <div className="actions">
            <button className="primary" disabled={busy} onClick={compress}>
              Compress PDF
            </button>
          </div>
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
        {(file || busy || error) && (
          <button className="quiet" onClick={reset}>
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
        <div className="result" aria-label="PDF compression result">
          <h3>
            {result.target === 'met' ? 'Under your target.' : 'Target not met.'}
          </h3>
          <p>
            {result.blob.size.toLocaleString()} bytes (
            {formatBytes(result.blob.size)}) · {result.pageCount}{' '}
            {result.pageCount === 1 ? 'page' : 'pages'} ·{' '}
            {(100 * (1 - result.blob.size / result.originalBytes)).toFixed(1)}%
            smaller
          </p>
          <p>
            {result.unchanged
              ? 'Original PDF returned unchanged.'
              : result.imagesOptimized
                ? `${result.imagesOptimized} embedded ${result.imagesOptimized === 1 ? 'image' : 'images'} recompressed · ${Math.round(result.quality! * 100)}% encoder quality · ${Math.round(result.imageScale * 100)}% image dimensions`
                : 'Lossless PDF compaction; original image bytes kept.'}
          </p>
          {result.target === 'not-met' && (
            <p>
              The target could not be reached with these settings. Try a larger
              target, a lower quality floor, or explicitly allow smaller image
              dimensions.
            </p>
          )}
          <ul>
            {result.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
          {url && (
            <a
              className="primary download"
              href={url}
              download={`${file?.name.replace(/\.[^.]+$/, '') ?? 'document'}-compressed-locafold.pdf`}
            >
              Download compressed PDF
            </a>
          )}
        </div>
      )}
      {blob && inspection && !busy && (
        <div className="pdf-review">
          {result && (
            <>
              <label htmlFor="compression-preview-document">
                Preview document
              </label>
              <select
                id="compression-preview-document"
                value={preview}
                onChange={(event) =>
                  setPreview(event.target.value as 'original' | 'output')
                }
              >
                <option value="original">Original PDF</option>
                <option value="output">Compressed PDF</option>
              </select>
            </>
          )}
          <label htmlFor="compression-preview-page">Preview page</label>
          <select
            id="compression-preview-page"
            value={page}
            onChange={(event) => setPage(Number(event.target.value))}
          >
            {inspection.pages.map((_, index) => (
              <option key={index} value={index}>
                Page {index + 1}
              </option>
            ))}
          </select>
          {inspection.previewLimited && (
            <p>
              Images above the preview limit may be omitted. Review the
              downloaded PDF in your PDF viewer.
            </p>
          )}
          <PdfPreview blob={blob} page={page} />
        </div>
      )}
      <p className="panel-footnote">
        Your original is never overwritten. Start over or switch PDF tools to
        clear temporary files.
      </p>
    </>
  );
}
