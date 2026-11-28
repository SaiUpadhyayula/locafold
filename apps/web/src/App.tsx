import { useEffect, useRef, useState } from 'react';
import {
  formatBytes,
  inspectImage,
  LIMITS,
  parseTarget,
  physicalPixels,
  type ImageMime,
} from '../../../packages/file-utils/src';
import type {
  ImageOptions,
  ImageResult,
} from '../../../packages/image-engine/src';
import { registerOffline } from './offline';

const defaults: ImageOptions = {
  mime: 'image/jpeg',
  width: 1200,
  height: 1200,
  fit: 'contain',
  rotation: 0,
  flipX: false,
  flipY: false,
  background: '#ffffff',
  quality: 0.9,
  allowDownscale: false,
  crop: { x: 0, y: 0, width: 100, height: 100 },
};

function useBlobUrl(blob?: Blob) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) {
      setUrl(undefined);
      return;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}

export function App() {
  const [toolkit, setToolkit] = useState<'image' | 'pdf'>('image');
  const [file, setFile] = useState<File>();
  const [options, setOptions] = useState<ImageOptions>(defaults);
  const [target, setTarget] = useState('');
  const [result, setResult] = useState<ImageResult>();
  const [error, setError] = useState('');
  const [stage, setStage] = useState('');
  const [busy, setBusy] = useState(false);
  const [offline, setOffline] = useState('Installing offline assets…');
  const [units, setUnits] = useState<'px' | 'mm'>('px');
  const [printSize, setPrintSize] = useState({
    width: 51,
    height: 51,
    dpi: 300,
  });
  const [locked, setLocked] = useState(true);
  const [ratio, setRatio] = useState(1);
  const worker = useRef<Worker | null>(null);
  const job = useRef(0);
  const importId = useRef(0);
  const picker = useRef<HTMLInputElement>(null);
  const sourceUrl = useBlobUrl(file);
  const resultUrl = useBlobUrl(result?.blob);

  useEffect(() => registerOffline(setOffline), []);
  useEffect(() => () => worker.current?.terminate(), []);

  function stop() {
    job.current++;
    worker.current?.terminate();
    worker.current = null;
    setBusy(false);
  }
  function invalidate() {
    setResult(undefined);
    setError('');
    setStage('');
  }
  function change(patch: Partial<ImageOptions>) {
    invalidate();
    setOptions((current) => ({ ...current, ...patch }));
  }

  async function selectFile(next?: File) {
    if (!next) return;
    stop();
    invalidate();
    const current = ++importId.current;
    setFile(undefined);
    try {
      if (!next.size || next.size > LIMITS.bytes)
        throw new Error('Choose an image smaller than 20 MB.');
      const bytes = await next.arrayBuffer();
      const details = inspectImage(new Uint8Array(bytes));
      // Browser decoding supplies oriented dimensions, matching the worker's EXIF normalization.
      const bitmap = await createImageBitmap(
        new Blob([bytes], { type: details.mime }),
        { imageOrientation: 'from-image' },
      );
      const { width, height } = bitmap;
      bitmap.close();
      if (current !== importId.current) return;
      setFile(next);
      setOptions({ ...defaults, mime: details.mime, width, height });
      setRatio(width / height);
      setUnits('px');
      setLocked(true);
    } catch (caught) {
      if (current === importId.current)
        setError(
          caught instanceof Error
            ? caught.message
            : 'This image could not be opened. Try another file.',
        );
    }
  }

  function process() {
    if (!file) return;
    invalidate();
    try {
      const id = ++job.current;
      const nextOptions = { ...options, target: parseTarget(target) };
      if (units === 'mm') {
        nextOptions.width = physicalPixels(printSize.width, printSize.dpi);
        nextOptions.height = physicalPixels(printSize.height, printSize.dpi);
      }
      if (typeof Worker === 'undefined')
        throw new Error(
          'This browser does not support processing workers. Try a current browser.',
        );
      const next = new Worker(new URL('./image.worker.ts', import.meta.url), {
        type: 'module',
      });
      worker.current = next;
      setBusy(true);
      setStage('Preparing image');
      next.onmessage = (
        event: MessageEvent<{
          id: number;
          type: string;
          stage?: string;
          result?: ImageResult;
          message?: string;
        }>,
      ) => {
        if (event.data.id !== job.current) return;
        if (event.data.type === 'progress') {
          setStage(event.data.stage ?? 'Processing');
          return;
        }
        if (event.data.type === 'done') {
          setResult(event.data.result);
          setStage('Ready to review');
        } else {
          setError(event.data.message ?? 'Processing failed.');
          setStage('');
        }
        next.terminate();
        worker.current = null;
        setBusy(false);
      };
      next.onerror = () => {
        if (id === job.current) {
          stop();
          setError(
            'Processing stopped unexpectedly. Try a smaller image or a current browser.',
          );
        }
      };
      next.postMessage({ id, file, options: nextOptions });
    } catch (caught) {
      stop();
      setError(
        caught instanceof Error
          ? caught.message
          : 'Could not start processing.',
      );
    }
  }

  function reset() {
    stop();
    importId.current++;
    invalidate();
    setFile(undefined);
    setOptions(defaults);
    setTarget('');
    if (picker.current) picker.current.value = '';
  }

  const extension =
    options.mime === 'image/jpeg' ? 'jpg' : options.mime.split('/')[1];
  const outputName = `${file?.name.replace(/\.[^.]+$/, '') || 'image'}-locafold.${extension}`;

  return (
    <div className="app">
      <header className="header">
        <a className="brand" href="/" aria-label="Locafold home">
          <img src="/icon.svg" alt="" />
          locafold<span>LOCAL FILE TOOLS</span>
        </a>
        <span className="privacy-pill">
          <span aria-hidden="true">◈</span> No uploads. Ever.
        </span>
      </header>
      <main id="main">
        <section className="intro">
          <p className="eyebrow">A LITTLE LIGHTER. ENTIRELY LOCAL.</p>
          <h1>
            Your files.
            <br />
            <span>Still your business.</span>
          </h1>
          <p>
            Make everyday files work for you. Resize, convert and compress
            images right on your device.
          </p>
          <div className="intro-facts">
            <span>✓ No accounts</span>
            <span>✓ No document storage</span>
            <span>✓ Works offline after setup</span>
          </div>
        </section>
        <div className="workspace">
          <aside className="sidebar">
            <p className="eyebrow">YOUR TOOLKITS</p>
            <button
              className={`toolkit ${toolkit === 'image' ? 'selected' : ''}`}
              onClick={() => {
                if (toolkit !== 'image') {
                  reset();
                  setToolkit('image');
                }
              }}
            >
              <span aria-hidden="true">▧</span>
              <span>
                Image Toolkit<small>Resize, convert & compress</small>
              </span>
            </button>
            <button
              className={`toolkit ${toolkit === 'pdf' ? 'selected' : ''}`}
              onClick={() => {
                reset();
                setToolkit('pdf');
              }}
            >
              <span aria-hidden="true">▤</span>
              <span>
                PDF Toolkit<small>Coming in the next milestone</small>
              </span>
            </button>
            <div className="local-note">
              <strong>Made to stay local.</strong>
              <p>
                Your files are processed in temporary memory. Start over or
                close this tab to clear them.
              </p>
              <span className="offline" role="status">
                {offline}
              </span>
            </div>
          </aside>
          <section
            className="tool-panel"
            aria-label={toolkit === 'image' ? 'Image editor' : 'PDF toolkit'}
          >
            {toolkit === 'pdf' ? (
              <div className="planned">
                <span className="tag">PLANNED</span>
                <h2>PDF tools are on the way.</h2>
                <p>
                  Merge documents, turn images into PDFs, and compress with
                  clear quality choices.
                </p>
                <p>
                  We’re verifying page and feature preservation before enabling
                  these tools. Try the Image Toolkit today.
                </p>
                <button className="primary" onClick={() => setToolkit('image')}>
                  Open Image Toolkit
                </button>
              </div>
            ) : (
              <>
                <div className="panel-title">
                  <div>
                    <p className="eyebrow">IMAGE TOOLKIT</p>
                    <h2>A better fit for your file.</h2>
                  </div>
                  <span className="tag">ON YOUR DEVICE</span>
                </div>
                <ol className="steps" aria-label="Workflow">
                  <li className="active">
                    1 <span>Select</span>
                  </li>
                  <li className={file ? 'active' : ''}>
                    2 <span>Adjust</span>
                  </li>
                  <li className={result ? 'active' : ''}>
                    3 <span>Review & save</span>
                  </li>
                </ol>
                <div
                  className="dropzone"
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => {
                    event.preventDefault();
                    if (!busy) void selectFile(event.dataTransfer.files[0]);
                  }}
                >
                  <div className="file-symbol" aria-hidden="true">
                    ▧
                  </div>
                  <h3>{file ? file.name : 'A small change starts here.'}</h3>
                  <p>
                    {file
                      ? `${formatBytes(file.size)} · Original stays unchanged`
                      : 'Drop an image here or choose one from your device.'}
                  </p>
                  <label className={`file-button ${busy ? 'disabled' : ''}`}>
                    {' '}
                    {file ? 'Choose another image' : 'Choose image'}
                    <input
                      ref={picker}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      disabled={busy}
                      onChange={(event) => {
                        void selectFile(event.target.files?.[0]);
                        event.target.value = '';
                      }}
                    />
                  </label>
                  <small>JPEG, PNG or WebP · Up to 20 MB / 24 megapixels</small>
                </div>
                {file && (
                  <>
                    <fieldset className="settings" disabled={busy}>
                      <legend>Make it yours</legend>
                      <div className="form-grid">
                        <label>
                          Output format
                          <select
                            value={options.mime}
                            onChange={(event) =>
                              change({ mime: event.target.value as ImageMime })
                            }
                          >
                            <option value="image/jpeg">JPEG</option>
                            <option value="image/png">PNG</option>
                            <option value="image/webp">WebP</option>
                          </select>
                        </label>
                        <label>
                          Maximum file size (KB)
                          <input
                            type="number"
                            min="0.001"
                            step="any"
                            placeholder="Optional, e.g. 300"
                            value={target}
                            onChange={(event) => {
                              invalidate();
                              setTarget(event.target.value);
                            }}
                          />
                          <small>
                            1 KB = 1,000 bytes. Result must be strictly below.
                          </small>
                        </label>
                        <label>
                          Dimension units
                          <select
                            value={units}
                            onChange={(event) => {
                              invalidate();
                              setUnits(event.target.value as 'px' | 'mm');
                            }}
                          >
                            <option value="px">Pixels</option>
                            <option value="mm">Millimeters + DPI</option>
                          </select>
                        </label>
                        <label>
                          Fit behavior
                          <select
                            value={options.fit}
                            onChange={(event) =>
                              change({
                                fit: event.target.value as ImageOptions['fit'],
                              })
                            }
                          >
                            <option value="contain">
                              Fit whole image with padding
                            </option>
                            <option value="cover">
                              Fill dimensions, crop edges
                            </option>
                            <option value="stretch">
                              Stretch to exact dimensions
                            </option>
                          </select>
                        </label>
                        {units === 'px' ? (
                          <>
                            <label>
                              Width (px)
                              <input
                                type="number"
                                min="1"
                                max="10000"
                                value={options.width}
                                onChange={(event) => {
                                  const width = Number(event.target.value);
                                  change({
                                    width,
                                    ...(locked
                                      ? {
                                          height: Math.max(
                                            1,
                                            Math.round(width / ratio),
                                          ),
                                        }
                                      : {}),
                                  });
                                }}
                              />
                            </label>
                            <label>
                              Height (px)
                              <input
                                type="number"
                                min="1"
                                max="10000"
                                value={options.height}
                                onChange={(event) => {
                                  const height = Number(event.target.value);
                                  change({
                                    height,
                                    ...(locked
                                      ? {
                                          width: Math.max(
                                            1,
                                            Math.round(height * ratio),
                                          ),
                                        }
                                      : {}),
                                  });
                                }}
                              />
                            </label>
                          </>
                        ) : (
                          <>
                            <label>
                              Width (mm)
                              <input
                                type="number"
                                min="1"
                                value={printSize.width}
                                onChange={(event) => {
                                  invalidate();
                                  setPrintSize({
                                    ...printSize,
                                    width: Number(event.target.value),
                                  });
                                }}
                              />
                            </label>
                            <label>
                              Height (mm)
                              <input
                                type="number"
                                min="1"
                                value={printSize.height}
                                onChange={(event) => {
                                  invalidate();
                                  setPrintSize({
                                    ...printSize,
                                    height: Number(event.target.value),
                                  });
                                }}
                              />
                            </label>
                            <label>
                              DPI for pixel calculation
                              <input
                                type="number"
                                min="1"
                                max="2400"
                                value={printSize.dpi}
                                onChange={(event) => {
                                  invalidate();
                                  setPrintSize({
                                    ...printSize,
                                    dpi: Number(event.target.value),
                                  });
                                }}
                              />
                              <small>
                                DPI metadata is not written yet. Preview shows
                                output pixels.
                              </small>
                            </label>
                          </>
                        )}
                        <label>
                          Rotation
                          <select
                            value={options.rotation}
                            onChange={(event) =>
                              change({
                                rotation: Number(
                                  event.target.value,
                                ) as ImageOptions['rotation'],
                              })
                            }
                          >
                            <option value="0">No rotation</option>
                            <option value="90">90° clockwise</option>
                            <option value="180">180°</option>
                            <option value="270">270° clockwise</option>
                          </select>
                        </label>
                        <label>
                          JPEG background / padding
                          <input
                            type="color"
                            value={options.background}
                            onChange={(event) =>
                              change({ background: event.target.value })
                            }
                          />
                          <small>
                            PNG and WebP retain transparency, including padding.
                          </small>
                        </label>
                        <label>
                          Quality: {Math.round(options.quality * 100)}%
                          <input
                            type="range"
                            min="0.35"
                            max="1"
                            step="0.01"
                            value={options.quality}
                            disabled={options.mime === 'image/png'}
                            onChange={(event) =>
                              change({ quality: Number(event.target.value) })
                            }
                          />
                          <small>
                            {options.mime === 'image/png'
                              ? 'PNG is lossless; quality does not change its size.'
                              : 'Target search can reduce quality to 35%.'}
                          </small>
                        </label>
                      </div>
                      <div className="checks">
                        {units === 'px' && (
                          <label>
                            <input
                              type="checkbox"
                              checked={locked}
                              onChange={(event) => {
                                setLocked(event.target.checked);
                                setRatio(options.width / options.height || 1);
                              }}
                            />
                            Lock dimension ratio
                          </label>
                        )}
                        <label>
                          <input
                            type="checkbox"
                            checked={options.flipX}
                            onChange={(event) =>
                              change({ flipX: event.target.checked })
                            }
                          />
                          Flip horizontally
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={options.flipY}
                            onChange={(event) =>
                              change({ flipY: event.target.checked })
                            }
                          />
                          Flip vertically
                        </label>
                        <label>
                          <input
                            type="checkbox"
                            checked={options.allowDownscale}
                            onChange={(event) =>
                              change({ allowDownscale: event.target.checked })
                            }
                          />
                          Allow smaller dimensions to meet the target
                        </label>
                      </div>
                      <details>
                        <summary>Crop by percentages</summary>
                        <p>
                          Coordinates apply after rotation and flipping. Process
                          to see the exact result.
                        </p>
                        <div className="form-grid">
                          {(['x', 'y', 'width', 'height'] as const).map(
                            (key) => (
                              <label key={key}>
                                Crop {key} (%)
                                <input
                                  type="number"
                                  min="0"
                                  max="100"
                                  value={options.crop[key]}
                                  onChange={(event) =>
                                    change({
                                      crop: {
                                        ...options.crop,
                                        [key]: Number(event.target.value),
                                      },
                                    })
                                  }
                                />
                              </label>
                            ),
                          )}
                        </div>
                      </details>
                    </fieldset>
                    <div className="actions">
                      <button
                        className="primary"
                        disabled={busy}
                        onClick={process}
                      >
                        Process image
                      </button>
                      {busy && (
                        <button
                          onClick={() => {
                            stop();
                            setStage(
                              'Cancelled. Temporary processing resources cleared.',
                            );
                          }}
                        >
                          Cancel
                        </button>
                      )}
                      <button className="quiet" onClick={reset}>
                        Start over
                      </button>
                    </div>
                    <p role="status" className="stage">
                      {busy && <span className="spinner" aria-hidden="true" />}
                      {stage}
                    </p>
                    {result && (
                      <div className="result" aria-label="Processing result">
                        <div className="result-heading">
                          <h3>
                            {result.target === 'met'
                              ? 'Under your target.'
                              : result.target === 'not-met'
                                ? 'Target not met.'
                                : 'Ready when you are.'}
                          </h3>
                          <strong>{formatBytes(result.blob.size)}</strong>
                        </div>
                        <p>
                          {result.blob.size.toLocaleString()} bytes ·{' '}
                          {result.width} × {result.height} px ·{' '}
                          {result.blob.type === 'image/png'
                            ? 'Lossless PNG encoding'
                            : `${Math.round(result.quality * 100)}% encoder quality`}
                        </p>
                        <ul>
                          {result.warnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                          ))}
                        </ul>
                        <a
                          className="primary download"
                          href={resultUrl}
                          download={outputName}
                        >
                          Download {extension.toUpperCase()}
                        </a>
                        <small>{outputName}</small>
                      </div>
                    )}
                    <div className="previews">
                      <figure>
                        <figcaption>Original</figcaption>
                        {sourceUrl && (
                          <img src={sourceUrl} alt="Original image" />
                        )}
                      </figure>
                      {resultUrl && (
                        <figure>
                          <figcaption>
                            Output — review details before saving
                          </figcaption>
                          <img src={resultUrl} alt="Processed output" />
                        </figure>
                      )}
                    </div>
                  </>
                )}
                {error && (
                  <p className="error" role="alert">
                    {error}
                  </p>
                )}
                <p className="panel-footnote">
                  Your original is never overwritten. Check important details
                  before using any result.
                </p>
              </>
            )}
          </section>
        </div>
        <section className="principles">
          <div>
            <strong>Private by design</strong>
            <p>
              Files never leave your device. No third-party scripts or tracking.
            </p>
          </div>
          <div>
            <strong>Honest about limits</strong>
            <p>
              Real sizes, clear trade-offs. A small file is only useful if it
              still works for you.
            </p>
          </div>
          <div>
            <strong>Ready to go offline</strong>
            <p>After setup, image tools keep working without a connection.</p>
          </div>
        </section>
      </main>
      <footer>
        <span>
          locafold <small>· Early access</small>
        </span>
        <p>No accounts. No uploads. Just your files, a little more useful.</p>
      </footer>
    </div>
  );
}
