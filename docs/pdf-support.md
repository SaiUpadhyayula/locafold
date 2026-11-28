# Initial PDF merge support

This is an initial PDF milestone, not the completed PDF MVP. Compression, merge then compress, and images-to-PDF remain planned. Extraction and the full page organizer remain P1 work.

## Supported operations

Import multiple PDFs, inspect page counts/media boxes/crop boxes/rotation and preservation blockers, reorder files or individual pages, preview one page at a time, merge every source page exactly once, review the output, and download locally. Page movement supports dragging and keyboard-operable move buttons. File order controls group pages by document while retaining each document's internal page order.

Processing runs in a dedicated worker that terminates on success, failure, cancellation, reset, or toolkit unmount. PDF.js parses previews in a separate worker; rendering uses one bounded canvas and the preview worker is destroyed after rendering. Source files and output remain in temporary memory. Object URLs are revoked on replacement, reset, and unmount. No document persistence or document requests are introduced.

| Input feature                                                     | Merge policy                                      | Evidence and remaining limits                                                                                                                                                           |
| ----------------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Plain text, embedded fonts, vector content                        | Copy pages without rasterizing                    | Exported content streams, font resources, dimensions, rotation, ordering, and page counts checked in synthetic unit fixtures; rendered colors and downloads checked in browser fixtures |
| Scanned images                                                    | Copy embedded image resources without re-encoding | Synthetic PNG scan rendered from merged output in browser coverage; broader JPEG/CCITT/JBIG2/JPX corpus remains release work                                                            |
| Page boxes and rotation                                           | Preserve all five page boxes and rotation         | Reopen every output and compare with the corresponding input page; rotated/cropped synthetic unit fixture                                                                               |
| Empty annotation arrays                                           | Allowed                                           | Plain-page fixtures exercise pdf-lib's empty arrays                                                                                                                                     |
| Annotations and links                                             | Block                                             | Synthetic link annotation fixture; no claim of annotation preservation                                                                                                                  |
| Forms                                                             | Block                                             | Synthetic form fixture in unit/browser coverage                                                                                                                                         |
| Signatures                                                        | Block                                             | Structural signature fixture; signature authenticity is never validated                                                                                                                 |
| Actions, scripts, attachments, optional content, tagged structure | Block when detected                               | Script/action fixtures and conservative catalog checks; detection is not a complete PDF conformance/security validator                                                                  |
| Unknown document-level catalog entries                            | Block                                             | Unknown-feature fixture; uncertainty does not imply preservation                                                                                                                        |
| External file streams                                             | Block                                             | External stream references are not fetched                                                                                                                                              |
| Encrypted PDFs                                                    | Reject; request an unlocked copy                  | Synthetic encryption-trailer rejection fixture; no password entry or decryption                                                                                                         |
| Corrupt or oversized PDFs                                         | Reject                                            | Synthetic invalid/header/size fixtures; malformed-file corpus remains incomplete                                                                                                        |
| Source document metadata                                          | Not carried into the new document                 | Disclosed in the UI; this is not a metadata sanitization tool                                                                                                                           |

Preservation is deliberately conservative. A successful copy is not evidence of universal viewer compatibility. Review every page and open important exports in the intended PDF viewer. No PDF feature is silently flattened to permit merging.

## Limits and previews

- At most 20 input files, 20,000,000 bytes per file, 40,000,000 bytes combined, and 200 pages combined.
- Page edges must be finite, positive, and at most 14,400 points. Rotation must be a multiple of 90 degrees. Embedded image dimensions must be valid and at most 24 megapixels.
- Preview canvas is bounded to 900 × 1,200 pixels and rendered sequentially. Download becomes available after a successful output-page preview; the user can inspect every page using the selector.
- Limits are provisional configuration values, not measured guarantees for phones or adversarial compressed PDFs. Real-device memory tests and a larger preservation corpus remain release gates.

PDF.js receives bytes rather than document URLs. The UI uses canvas rendering, without a scripting manager, clickable annotation layer, or automatic PDF actions. Its binary-data adapter resolves only exact bundled font/CMap/codec asset names. Matching workers, fonts, character maps, WebAssembly modules and codec fallbacks join the production service worker's application-asset allowlist. The CSP allows WebAssembly compilation for bundled decoders; it does not enable JavaScript `eval`. The current browser tests simulate the configured CSP; actual Cloudflare response headers still require deployment verification.

## Dependencies and validation

Pinned engines: pdf-lib 1.17.1 (MIT) and pdfjs-dist 6.5.438 (Apache-2.0), with bundled font/CMap/codec notices distributed in `/pdf-third-party-notices.txt`. Only installed local assets are used. npm's online audit reported no advisories against these new production dependencies; existing development-tool advisories in Vite, Vitest, and typescript-eslint remain separate maintenance work.

Regression sources are `packages/pdf-engine/src/index.test.ts` and `tests/e2e/pdf.spec.ts`. They cover exported bytes and structure, preservation blockers, order changes, output preview pixels, downloads, cancellation/recovery, mobile viewport overflow, request allowlisting, offline reload/processing, cache contents, and the configured CSP. Test execution results belong in the delivery report; the presence of a test alone does not establish a pass. Physical-device testing remains outstanding.

Validation on 2026-11-28 with Node 22.23.5: `npm run check` passed, including all 15 unit tests; the complete Playwright suite passed all 36 browser tests across Chromium, Firefox, and WebKit. PDF tests account for 15 of those browser cases. Generated screenshots were visually reviewed to confirm the complete page and text render in the output preview.
