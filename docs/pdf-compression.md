# PDF compression support

Open **PDF Toolkit → Compress PDF**. Choose a single PDF, a preset (100/300/500 KB or 1 MB) or a custom decimal KB target, and a compression level. Preview the original/output and download locally. Jobs are cancellable; switching tools or starting over releases document references, preview URLs and workers.

## Behavior

The original bytes are always a candidate. If they are already strictly below the target, they are returned unchanged. Otherwise the engine tries lossless PDF object-stream compaction, then supported embedded-image recompression. It measures the final serialized PDF rather than estimating success from image sizes. Equality with the target is a failure. The output never exceeds the original byte count; a smaller permitted result may still report **Target not met**.

Pages are not rasterized or rebuilt from screenshots. Embedded image references are retained while eligible image streams are replaced with smaller JPEG streams. Text/page content, forms, links, tags, catalog references, physical page boxes and rotation remain in the same document. Reopened output is checked for catalog and page geometry consistency. This is an initial verified subset, not a universal PDF preservation guarantee or a PDF sanitization tool.

| Setting                                 | Search policy                                                                       |
| --------------------------------------- | ----------------------------------------------------------------------------------- |
| Lossless                                | Compact PDF objects; keep image bytes unchanged                                     |
| High quality                            | Try JPEG encoder quality 90%, 82.5%, 75%                                            |
| Balanced                                | Try 90%, 72.5%, 55%                                                                 |
| Smaller file                            | Try 90%, 65%, 40%                                                                   |
| Allow smaller embedded image dimensions | After trying full dimensions, try 75% and 50%; physical page sizes remain unchanged |

The engine searches resolution before quality and returns the first measured feasible candidate. If none qualifies, it retains the smallest measured permitted PDF. This bounded ladder is a practical heuristic, not a guarantee of optimal perceptual quality. Encoder percentages are not readability scores; inspect small text and fine detail before saving. Each image is decoded sequentially, its bitmap is closed and its canvas cleared, and a replacement is used only when its image bytes are smaller.

## Supported images and limits

- Inputs: at most 20,000,000 bytes and 200 pages; encrypted/unreadable files are rejected.
- Recompression: indirect image XObjects with 8-bit DeviceRGB/DeviceGray samples, JPEG (`DCTDecode`), Flate (`FlateDecode`), or unfiltered pixels.
- Flate prediction: no prediction or PNG predictors 10–15, with consistent colors/columns/bit depth. Inflation is bounded to the declared expected pixel data, and malformed rows/data retain the original image.
- Embedded JPEG EXIF orientation is removed from the decoder input so PDF page operators continue to define image placement; recompressed output dimensions are independently checked. This does not rotate/rewrite source pages.
- Per image: at most 12 megapixels and 10,000 pixels per edge. Larger images remain unchanged. This processing limit is separate from the 24-megapixel preview limit and the merge workflow's ability to copy larger scans unchanged.
- ICC/CMYK/indexed color, soft/color-key masks, custom decode arrays, TIFF prediction, CCITT/JBIG2/JPX and other unverified variants remain unchanged. JPEG and PNG-predictor behavior has synthetic browser coverage; the broader codec/color corpus and real-device memory/quality calibration remain release work.
- Worker `OffscreenCanvas` and `createImageBitmap` are required for image recompression; Flate decoding uses local `DecompressionStream`. Lossless mode does not require browser image encoding.

Unsupported images and images that fail validation are disclosed, rather than removed or decoded with guessed settings. Lossless compaction may be the only available reduction for such a document. No remote codecs, document requests, storage, analytics, or new dependencies are introduced.

## Signatures and validation

Signed files are kept byte-for-byte unchanged by default. A detected signature exposes an explicit option to permit rewriting and invalidate signature validity. Signature authenticity is never checked. A file already under the target remains unchanged even when rewriting was permitted.

Engine tests reopen lossless exports and check text streams, forms/values, links, tags/catalog entries, page boxes, rotation, signature protection and strict target equality. Browser tests decode actual exported JPEG bytes, verify dimensions/colors and PDF structure, exercise EXIF orientation, bounded Flate decoding, explicit downscaling, infeasible targets, cancellation, settings invalidation, signed-file consent, privacy request allowlists, and offline operation. Compression shares the existing bundled worker and application-asset-only service-worker inventory.

Validation on 2026-11-28 with Node 22.23.5: `npm run check` passed with 26 unit tests, and the complete Playwright suite passed 57 browser cases across Chromium, Firefox and WebKit, including 15 compression cases. The compression result screenshot was visually reviewed. Physical-device quality/memory testing and a broader PDF preservation corpus remain release work.
