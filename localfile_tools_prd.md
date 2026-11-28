# Product Requirements Document
## LocalFile Tools — Privacy-First PDF & Image Toolkit

**Version:** 1.0 (Draft)  
**Date:** 21 November 2026  
**Platforms:** Web/PWA, Android, iOS  
**Document owner:** Product & Engineering  
**Status:** Ready for technical discovery and MVP planning

---

## 1. Executive Summary

LocalFile Tools is a privacy-first application for everyday PDF and image operations. Users can compress files to a specified size, merge PDFs, convert images and PDFs, and crop, resize, or rotate photos without uploading documents to a server. Every processing operation takes place on the user's device, including in the Android and iOS apps.

The initial product will be a static, offline-capable React/TypeScript web application; the mobile applications will reuse its interface and processing logic through Capacitor where practical. Backend services, accounts, databases, document storage, AI image alteration, and cloud processing are outside the MVP. Static hosting should fit a free tier where available, with a custom domain as the principal recurring web expense.

**Product promise:** “Your files stay on your device. Compress, convert, and edit PDFs and images without uploading them.”

**Critical caveat:** A requested compression target cannot always be achieved at acceptable quality. The product must report the actual output size, preserve usability where possible, and clearly explain trade-offs. It must never claim compliance with an upload portal or guarantee a file will be accepted.

## 2. Problem, Users, and Jobs to Be Done

People handling passports, naturalisation certificates, apostilles, scans, forms, photographs, and other documents regularly face strict upload limits such as 300 KB or 1 MB. Existing tools can be fragmented, difficult to operate on mobile, or require transferring sensitive files to external servers.

**Primary user segments**

- Individuals completing government, immigration, education, or employment applications.
- Users scanning documents or preparing photographs for online submissions.
- Mobile-first users who need quick file conversion and compression.
- Privacy-conscious users unwilling to upload personal documents.

**Core jobs to be done**

1. “Make this PDF smaller than 300 KB without losing important details.”
2. “Combine the front and back scans into one PDF, in order, under 1 MB.”
3. “Turn several phone photos into a single PDF.”
4. “Crop, rotate, resize, or convert an image to the requested pixel or print dimensions.”
5. “Run these operations on my phone without sending files to a server.”

## 3. Goals and Non-Goals

### Goals

- Provide a coherent PDF Toolkit and Image Toolkit with consistent steps: select, configure, process, preview, download.
- Keep user document contents fully on-device; make privacy verifiable through network testing.
- Support common strict file-size limits and custom targets with transparent quality feedback.
- Retain page order and original content unless a user explicitly requests a destructive transformation.
- Ship a responsive PWA, then iOS/Android apps sharing as much code as practical.
- Keep recurring web infrastructure costs near zero by using static hosting and no processing servers.

### Non-goals (MVP)

- User accounts, cloud storage, sync, collaboration, or document history.
- OCR, text editing inside PDFs, PDF form authoring, e-signatures, or redaction.
- AI image generation, face enhancement, background replacement, or biometric assessment.
- Automatic passport/OCI regulatory approval or identity-document authenticity verification.
- Server-side jobs, email delivery, integrations, advertising, or subscriptions.
- Full preservation of every advanced PDF feature after aggressive compression; preservation limitations must be disclosed.

## 4. Scope and Priorities

| Module | Capability | Phase | Priority |
|---|---|---|---|
| PDF Toolkit | Compress PDF to a target size | MVP | P0 |
| PDF Toolkit | Merge PDFs with page order controls | MVP | P0 |
| PDF Toolkit | Merge then compress | MVP | P0 |
| PDF Toolkit | Images to multi-page PDF | MVP | P0 |
| PDF Toolkit | PDF pages to JPEG/PNG | Phase 2 | P1 |
| PDF Toolkit | Extract, delete, rotate, reorder pages | Phase 2 | P1 |
| Image Toolkit | Compress JPEG/PNG/WebP images | MVP | P0 |
| Image Toolkit | Resize by pixels or print dimensions/DPI | MVP | P0 |
| Image Toolkit | Interactive freeform/preset crop | MVP | P0 |
| Image Toolkit | JPEG/PNG/WebP conversion | MVP | P0 |
| Image Toolkit | Rotate/flip and EXIF orientation handling | MVP | P0 |
| Shared | Batch results and ZIP download | Phase 2 | P1 |
| Shared | Offline-capable PWA | MVP | P0 |
| Shared | Android/iOS app distribution | Phase 2 | P1 |
| Processing | Advanced structure-preserving PDF optimization | Phase 3 | P2 |

## 5. User Experience and Primary Workflows

### Common workflow

1. Choose **PDF Toolkit** or **Image Toolkit**, then a specific operation.
2. Add files through file picker or drag-and-drop (or native picker/share integration on mobile).
3. Configure only relevant options: target size, format, page order, dimensions, crop, quality.
4. Tap **Process**; display progress, allow cancellation, and keep UI responsive.
5. Preview output and display original size, final size, and whether the target is met.
6. Download/export the result; provide **Start over** and clear temporary resources.

### Workflow A: PDF compression

User selects a PDF, chooses a preset (**100 KB**, **300 KB**, **500 KB**, **1 MB**) or a custom size, and chooses **Preserve PDF features** or **Allow flattened pages for stronger compression**. The default is preserve. Processing tries safe reductions first. If the selected target is not achievable, the app shows the best result and the reason, with an option to permit more aggressive compression. All visual results must be previewable before saving.

### Workflow B: Merge and compress

User selects multiple PDF files, drags them into order, optionally previews pages, merges, and optionally chooses a final size target. The merged PDF contains all selected pages in the displayed sequence. Recompression must not silently drop pages or annotations.

### Workflow C: Images to PDF

User selects multiple JPEG/PNG/WebP files, reorders them, chooses A4/Letter/original-size/custom pages, selects fit/fill and margins, then exports one multi-page PDF. Optional compression can be applied with quality disclosure.

### Workflow D: Image crop, resize, and convert

User chooses a photo and crops using freeform or aspect-ratio presets. Resize supports exact pixel width/height or physical dimensions plus DPI (for example 51 × 51 mm at 300 DPI). Users can lock aspect ratio, choose fit/fill, rotate, set output format and file-size target, preview, then export. No facial features or subject matter are fabricated or altered.

## 6. Functional Requirements and Acceptance Criteria

### PDF Toolkit

| ID | Requirement | Acceptance criteria |
|---|---|---|
| PDF-01 | PDF import and validation | Recognizes PDF input; reports unreadable, unsupported, or password-protected files with actionable errors; never sends files to a server. |
| PDF-02 | Target-size compression | Supports preset/custom byte targets and strictly measures exported file size; shows success only if output is below the target. |
| PDF-03 | Compression modes | Preserve-features mode is default; flatten/rasterize is explicit opt-in with selectable-text, link, form, signature, and image-quality warnings. |
| PDF-04 | Compression quality | Tries multiple quality/resolution settings locally; displays preview and reports if a target is infeasible without unacceptable degradation. |
| PDF-05 | Merge | Combines two or more PDFs in user-defined order; output page count equals the sum of included pages. |
| PDF-06 | Merge + compress | Allows a target-size compression pass on a merged PDF; does not silently change page count. |
| PDF-07 | Images to PDF | Supports JPEG, PNG, WebP; one or more images; selectable page size, orientation, ordering, margins, and fit behavior. |
| PDF-08 | PDF to images (P1) | Renders selected/all PDF pages as JPEG or PNG, with resolution/quality settings and ZIP export for multiple pages. |
| PDF-09 | Page management (P1) | Extracts, deletes, rotates, and reorders selected pages with an accurate preview. |

### Image Toolkit

| ID | Requirement | Acceptance criteria |
|---|---|---|
| IMG-01 | Image import | Accepts JPEG, PNG, and WebP where supported; validates actual decoded format and provides clear unsupported-file errors. |
| IMG-02 | Target-size compression | Supports preset/custom maximum size, iterative quality adjustments, and optional downscaling with user-visible trade-offs. |
| IMG-03 | Resize | Accepts exact width/height in pixels; aspect ratio can be locked or unlocked; fit/fill behavior is unambiguous. |
| IMG-04 | Physical dimensions | Accepts mm/cm/in plus DPI and writes appropriate pixel output and print-density metadata where supported; shows resulting pixels. |
| IMG-05 | Crop | Provides interactive crop handles, repositioning, zoom, 1:1, 4:3, 3:2, 16:9, and custom aspect ratios; crop matches preview. |
| IMG-06 | Format conversion | Supports JPEG, PNG, and WebP conversions; handles transparency when converting to JPEG via an explicit background-color choice. |
| IMG-07 | Rotate and flip | Supports 90/180/270-degree rotation, horizontal/vertical flips, and correct handling of source EXIF orientation. |
| IMG-08 | Content integrity | No AI-generated details, retouching, or silent facial alteration; originals remain unchanged in the user's file system. |

### Shared Application

| ID | Requirement | Acceptance criteria |
|---|---|---|
| APP-01 | Preview and comparison | Displays source/output previews where feasible, file size, dimensions/page count, compression reduction, and warnings. |
| APP-02 | Export | Creates a local download or native file save/share action; indicates filename, extension, and actual file size. |
| APP-03 | Task feedback | Displays progress, cancel, success, and recoverable error states; no UI freeze for typical test files. |
| APP-04 | Mobile layout | Main flows are usable on common phone screens with touch-friendly crop/reorder interactions. |
| APP-05 | Offline | After initial installation/cache, supported operations work without network access; missing cached assets yield clear messages. |
| APP-06 | No account | All core tools function without sign-up or sign-in. |
| APP-07 | Privacy | No document payloads, derived images, extracted content, or filenames are sent to any service. |

## 7. Compression Rules and Quality Policy

- File size uses a clear decimal definition: **1 MB = 1,000,000 bytes** and **300 KB = 300,000 bytes**. Results must be strictly below the selected maximum.
- Compression has three strategies: **lossless/minimal-change**, **lossy image optimization**, and **flattened/rasterized PDF**. The last strategy requires explicit consent for PDFs that contain more than scanned-page imagery.
- The engine should choose the highest-quality feasible result below the target, rather than aiming for the smallest possible file by default.
- If compression fails to achieve the target, report **Target not met** and offer a larger limit, more aggressive settings, or the best available output. Do not show a false success state.
- Never automatically delete pages or crop important content to meet a file-size limit.
- Preserve digital signatures, forms, links, and selectable text where technically possible; if an operation would invalidate or remove such features, warn before execution. Digitally signed PDFs should not be modified without explicit user acknowledgement.
- A visual preview is informational, not a guarantee of legal or government-portal acceptance.

## 8. Privacy, Security, and Data Handling

**Privacy invariant:** Document data is processed and exported entirely on the device. Hosting may serve static application assets, but it must not receive the contents of users' files.

- Do not implement document-upload endpoints or cloud processing APIs.
- Do not send filenames, OCR data, metadata, thumbnails, document text, or binary contents to analytics, error-reporting, or advertising services.
- Keep user files in transient browser memory where possible; if native mobile temporary files are necessary, use application-private storage, clear them after completion/cancellation, and disclose their existence accurately.
- Cache application code, fonts, and WASM assets for offline use; do **not** cache user documents in service workers, IndexedDB, or localStorage by default.
- Revoke object URLs, release image/PDF buffers, and terminate idle workers on completion or cancellation.
- Process uploaded documents with maintained, reviewed dependencies and test malformed inputs. Use an appropriate Content Security Policy and avoid third-party scripts in processing screens.
- Provide a clear in-product privacy explanation and test network behavior with browser developer tools and mobile traffic inspection.
- No account and no document retention/history in the MVP.

## 9. Technical Architecture and Deployment

**Preferred stack:** React + TypeScript + Vite; pdf-lib for creation/merging/page operations; PDF.js for rendering; Canvas and image APIs for standard cropping/resizing/encoding; Web Workers for expensive tasks; optional WebAssembly codecs or PDF engines only where capability or benchmarks justify them; Capacitor for packaged mobile apps.

**Shared packages (suggested):**

- `apps/web`: responsive PWA interface and static deployment.
- `apps/mobile`: Capacitor shell, native file picking/export, platform integrations.
- `packages/pdf-engine`: platform-agnostic PDF operation contracts and implementations.
- `packages/image-engine`: image operation contracts and implementations.
- `packages/ui`: shared components and previews.
- `packages/file-utils`: validation, byte targets, memory cleanup, and downloads.

Suggested function contracts include `compressPdf(file, options)`, `mergePdfs(files, options)`, `imagesToPdf(images, options)`, `resizeImage(file, options)`, and `compressImage(file, options)`. Return an output blob, byte size, warnings, and completion status. Keep implementation details behind adapters so a WASM or native engine can later replace a JavaScript one without changing UI flows.

**Hosting:** Static web hosting (Cloudflare Pages free tier is a candidate, subject to current provider terms, package sizes, and fair-use policies). No database, backend compute, object storage, or processing API. Distribute mobile builds through the normal app stores, subject to separate account fees and review requirements. Bundle assets needed for offline operation.

## 10. Nonfunctional Requirements

| Category | Requirement |
|---|---|
| Performance | Common operations should remain responsive; use worker threads, page-by-page processing, and memory cleanup. Establish device-specific time thresholds during benchmarking rather than promising fixed durations prematurely. |
| Memory | Avoid rendering all large PDF pages simultaneously; bound concurrent jobs, detect memory-pressure scenarios where possible, and fail gracefully. |
| Reliability | Completed downloads must open correctly in mainstream PDF viewers/image apps; preserve expected page counts/dimensions. |
| Compatibility | Test current stable Chrome, Safari, Firefox, and Edge, plus relevant iOS/Android WebViews. Detect API or codec support at runtime. |
| Accessibility | Keyboard navigation, visible focus, accessible form labels, sufficient contrast, and touch targets appropriate for phones. |
| Offline | PWA must perform core operations without a connection once required application assets are cached. |
| Observability | Do not capture file content or filenames. Use opt-in feedback or aggregate, content-free operational metrics only if later justified. |
| Cost | Aim for €0/month static hosting at MVP scale; no required server, storage, database, or per-file processing fees. Review provider limits periodically. |

## 11. MVP Release Plan

**Milestone 1 — Foundation**

- Responsive app shell with PDF and Image Toolkit navigation.
- File import, validation, preview, local download, progress/cancel, error handling.
- Offline asset caching, security controls, worker infrastructure.

**Milestone 2 — Image Toolkit (P0)**

- Crop, resize by pixels/physical units, rotate/flip, convert JPEG/PNG/WebP, target-size compression.
- Test EXIF orientation, transparency, print-density metadata, and compression failures.

**Milestone 3 — PDF Toolkit (P0)**

- PDF merge; images-to-PDF; scanned-PDF compression with explicit quality modes; merge-and-compress workflow.
- Validate page count, document readability, target success reporting, and preserved features or warnings.

**Milestone 4 — Web launch**

- Cross-browser/mobile-web testing, privacy audit, accessibility check, offline verification, hosting-cost review, and user-facing documentation.

**Milestone 5 — Mobile and P1**

- Capacitor Android/iOS packaging, native file picker/share/save, mobile performance tuning.
- PDF-to-images, page organizer, multi-file ZIP exports.

**Milestone 6 — Advanced capabilities (P2)**

- Evaluate structure-preserving PDF optimization and WebAssembly/native codecs based on observed failure cases, benchmarks, licenses, and product demand.

## 12. End-to-End Acceptance Scenarios

| Scenario | Expected result |
|---|---|
| Two-page 5 MB scanned passport compressed to 1 MB | Produces valid PDF below 1,000,000 bytes if achievable; displays both pages and quality preview; otherwise transparently reports failure. |
| Two passport scans merged in specified order | Output has exactly two pages in specified order; visible thumb impressions are not removed by merge. |
| Merge plus 300 KB target | Applies compression to merged result, measures actual bytes, and avoids falsely claiming success if target cannot be met. |
| 630 × 810 JPEG under 1 MB | Exports JPEG with exact pixel dimensions and verified byte size; does not use AI alteration. |
| 51 × 51 mm photo at 300 DPI | Exports intended print dimensions with approximately 602 × 602 pixels and appropriate density metadata, explaining rounding. |
| PNG with transparency converted to JPEG | Requests or uses a visible user-selected background color; output has no unexpected black/transparent regions. |
| Text-based PDF flattened for compression | Only proceeds after a warning and explicit opt-in; user is informed selectable text/links/forms may be lost. |
| App used without internet after install | Supported operations run using cached application assets without document network transfers. |
| Corrupt or encrypted PDF | Shows actionable error; original file remains unchanged; no application crash. |
| Cancel long compression on mobile | Stops processing, frees temporary resources, and keeps application usable. |

## 13. Success Metrics

- **Functional completion:** At least 95% of eligible test cases for each P0 operation generate a valid file (excluding unsupported or intentionally infeasible targets).
- **Target honesty:** 100% of displayed “under target” claims match measured exported byte counts.
- **Privacy:** Zero file-content or filename transmissions in automated web/mobile network inspection tests.
- **Integrity:** 100% of merge/page-order test cases retain the expected pages in the requested order.
- **Usability:** New test participants can complete a standard compression or conversion flow without training.
- **Cost discipline:** Static hosting and delivery should remain within a free tier at initial usage; costs and asset sizes are reviewed before launch and at traffic milestones.

Metrics should be gathered through local automated test suites, opted-in feedback, and aggregate content-free hosting information, not invasive file tracking.

## 14. Risks, Constraints, and Mitigations

| Risk | Mitigation |
|---|---|
| Aggressive compression makes passport text unreadable | Preview, iterative quality search, warnings, and no false success claims. |
| Rasterizing PDFs removes text, forms, hyperlinks, or signatures | Preserve-features default; separate opt-in flattening mode; feature-detection warnings. |
| Mobile WebView memory crashes on large files | Sequential page processing, workers where supported, job limits, cleanup, device testing. |
| Browser codec support varies | Runtime feature detection and explicit format limitations/fallbacks. |
| WASM bundles increase download size and license exposure | Introduce selectively, lazy-load, audit licenses, and keep baseline JS path. |
| Static-hosting free tier changes or high traffic increases costs | Cache assets aggressively, keep bundle lean, review provider terms, and support migration to another static host. |
| Users assume official passport/OCI approval | State that size/format can be checked but agency acceptance cannot be guaranteed. |
| App-store policies affect thin web wrappers | Provide a polished, mobile-appropriate file workflow and native file integrations. |

## 15. Release Decisions and Open Questions

**Decisions for MVP**

- Two toolkits only: PDF Toolkit and Image Toolkit.
- Static-first web deployment; no backend or accounts.
- Client-side document processing; never upload document contents.
- React/TypeScript with modular processing engines; WASM is optional.
- Compression presets plus custom byte targets; explicit quality and flattening trade-offs.
- Browser-first launch, mobile apps next.

**Questions to validate during technical discovery**

1. What initial file-size and page-count limits are reliable across target mobile devices?
2. Which PDF compression library/strategy best preserves mixed-content documents without unacceptable code size or licensing cost?
3. Which browser and WebView versions reliably support the intended image codecs and print-density metadata?
4. Does the mobile app need offline import/export through native filesystem plugins for all file providers?
5. Which PDF feature-detection checks are feasible before offering flattening?

**Definition of MVP done:** A user can import a file, perform every P0 PDF/Image operation, clearly see size/quality trade-offs, and export a valid result while offline, with automated evidence that no document data leaves the device.
