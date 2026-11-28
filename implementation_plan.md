# LocalFile Tools Implementation Plan

Implement the P0 workflows in [the PRD](localfile_tools_prd.md) as a static React and TypeScript PWA, with all document processing on-device. Establish PDF preservation capabilities, image metadata support, and mobile memory limits before committing to release scope. Ship the web application first; package mobile apps and add P1 tools afterward.

The repository implements the web foundation, initial image workflows, and an initial PDF inspection/order/merge workflow. See README.md and docs/pdf-support.md for current capabilities. Remaining milestones, budgets, and estimates below are planning decisions, not completed functionality or measured device capabilities.

## 1. Scope and release gates

The web MVP includes PDF compression, PDF merge with order controls, merge then compression, images to PDF, and image crop, resize, rotation, flipping, conversion, and compression. Every tool must support preview, cancellation, local export, and offline execution after required assets are cached.

Defer PDF extraction and page organization, PDF to images, ZIP downloads, native distribution, and advanced PDF optimization to the phases specified in the PRD. Do not add accounts, uploads, document history, analytics, or a processing backend.

Three discoveries gate implementation:

| Gate | Experiment | Required decision |
| --- | --- | --- |
| PDF integrity | Round-trip text, scans, mixed pages, links, annotations, forms, signatures, and encrypted files through candidate operations. Compare both structure and rendering. | Publish an operation-specific support matrix. Implement preservation only for verified feature combinations; block unsupported transformations rather than silently losing features. |
| Image output | Decode, transform, encode, and independently inspect JPEG, PNG, and WebP on target browsers. Verify orientation, transparency, exact dimensions, and density metadata. | Select metadata writers and encoding fallbacks. Explicitly report unsupported density metadata. |
| Device limits | Run increasing input byte sizes, image pixel counts, PDF page counts, and render resolutions on a modest Android phone and an iPhone, plus desktop browsers. | Set documented import, decoded-pixel, page, render, and job limits with conservative headroom. |

The PRD's preserve-features default does not imply that all PDFs can be made smaller. Minimal-change compression may return the original bytes with “Target not met.” Strong scanned-PDF compression can initially use explicitly permitted rasterization. If P0 acceptance requires stronger compression while retaining PDF structure, select a proven additional engine in discovery or revise scope explicitly; do not silently defer this dependency to P2.

## 2. Architecture and repository layout

Use an npm workspace with one lockfile, strict TypeScript, React, and Vite. Use ESLint and Prettier, Vitest for engine and component checks, and Playwright for browser workflows. Pin reviewed dependency versions during setup and record licenses and security review results.

```text
apps/web/                    React routes, workflow state, PWA, worker entrypoints
packages/pdf-engine/         Inspection, merge, creation, compression adapters
packages/image-engine/       Decode, transforms, encode, density metadata
packages/file-utils/         Input checks, byte targets, resource ownership
packages/ui/                 Accessible controls, previews, result summaries
tests/fixtures/              Synthetic documents and expected properties
tests/e2e/                   Workflows, privacy, offline, cancellation
docs/                        Support matrix, benchmarks, release checklist
```

Create each package when it first has executable responsibilities. Add `apps/mobile/` during the mobile phase. Keep browser and native import/export adapters outside the processing engines so engines do not depend on React, the DOM UI, or Capacitor.

The main thread owns UI state and user consent. A job controller validates requests, schedules one expensive job at a time, and communicates with dedicated workers. Engines own processing and emit typed progress events. Export adapters receive final blobs; workers must not fetch document resources.

Use pdf-lib provisionally for creation and merge, and the public PDF.js display API for inspection and preview. Bundle PDF.js and its matching worker locally; include any required character maps, fonts, or codec assets in the offline asset inventory. PDF.js distinguishes its stable display API from advanced internal APIs, so isolate any unavoidable internal dependency behind a versioned adapter. [PDF.js architecture and asset layout](https://mozilla.github.io/pdf.js/getting_started/).

## 3. Processing contracts and resource ownership

Expose `inspectPdf`, `compressPdf`, `mergePdfs`, `imagesToPdf`, `transformImage`, and `compressImage`. Compose resize, crop, rotation, and conversion through a single image transformation pipeline to avoid repeated decoding and quality loss.

Each request contains a job ID, operation, immutable options, input handles or buffers, and explicit acknowledgements where required. Progress events include stage, completed work, and total when known; show indeterminate progress when work cannot be estimated reliably.

Successful processing returns the output blob, actual MIME type, byte count, dimensions or page count, applied settings, warnings, and target status (`not-requested`, `met`, or `not-met`). Cancellation and failure are separate outcomes. Typed errors cover invalid input, encryption, unsupported features, resource limits, encoding, and internal processing failures. Keep diagnostic messages free of filenames and document content.

Use this workflow state machine:

```text
select -> inspect -> configure -> acknowledge when required -> process -> review -> export
             |                                               |
             +-> recoverable error                cancel -> configure
```

Transfer buffers where safe, while retaining a reliable way to reread the source File for retries. Release page render tasks, image bitmaps, canvases, intermediate buffers, and worker references after use. Revoke preview URLs on replacement or reset; retain the selected result only while it is needed for preview/export. On cancellation, request cooperative cancellation, then terminate the job worker if necessary and ignore late events using the job ID. “Start over” clears all retained documents.

## 4. Image pipeline

1. Check file signatures and decode successfully; do not trust filename extensions or picker MIME types. Reject corrupt, unsupported, or oversized inputs before allocating full output surfaces where possible. Detect animated formats and reject them or require explicit single-frame consent.
2. Normalize EXIF orientation exactly once. Store editing coordinates against the oriented source and apply a defined transform order: orientation, user rotation/flip, crop, resize, background composition, encode.
3. Use one coordinate transformation for crop preview and export. Support touch handles, repositioning, zoom, freeform crop, specified aspect presets, and custom ratios. Provide keyboard-operable controls and numeric alternatives.
4. Define resize semantics explicitly: contain preserves the whole image with visible padding; cover fills the requested box and previews clipping; stretch applies only when the user unlocks the aspect ratio. Compression must not introduce additional cropping.
5. Convert physical dimensions using `pixels = round(mm / 25.4 * DPI)` or equivalent unit conversion. Show rounding and resulting pixel dimensions; 51 mm at 300 DPI becomes 602 pixels. Define original-size PDF image placement using explicit density, with a visible default when metadata is absent.
6. Encode JPEG, PNG, or WebP after probing actual output support. Check the returned blob type and signature because unsupported Canvas output formats can fall back to PNG. JPEG requires a visible background-color selection for transparent inputs.
7. Add or replace print-density metadata after encoding where supported. Implement and independently verify JPEG and PNG support first; verify a standards-compatible WebP path during discovery or disclose its metadata limitation. Canvas encoding alone writes 96 DPI where density metadata is supported. [Canvas encoding behavior](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas/convertToBlob).

Use OffscreenCanvas in workers where supported. Benchmark a yielding main-thread fallback on the supported browser matrix; if it cannot remain usable within the published limits, require a worker-capable codec or reject that operation with an actionable explanation.

For size targets, use a bounded quality search for lossy formats, retain measured candidates, and refine near the feasible boundary. Do not assume encoded size is perfectly monotonic. PNG quality sliders do not provide equivalent lossy compression: offer explicit downscaling or conversion, or evaluate a lossless optimizer. Downscaling requires permission and is disabled when exact output dimensions are required. Preserve source metadata only where explicitly needed, such as print density; document removal of location and other incidental metadata.

## 5. PDF workflows and preservation

### Import and feature inspection

Parse locally and report page count, page boxes, rotation, encryption, and detectable text, annotations, links, forms, and signature structures. Treat inspection uncertainty as unknown, never as proof that a feature is absent. Reject encrypted documents in the MVP with instructions to provide an unlocked copy; pdf-lib explicitly does not support them, and its ignore-encryption option does not decrypt them. [pdf-lib encryption guidance](https://github.com/Hopding/pdf-lib#encryption-handling).

Maintain operation-specific handling for signed files. Any rewriting, merging, or rasterization requires explicit acknowledgement that signature validity will not be retained. The MVP does not validate signature authenticity. For unsupported or uncertain feature preservation, block preserve mode and explain available alternatives. Never infer safe flattening solely from the absence of extracted text.

### Merge and images to PDF

Represent merge order as a stable ordered list of source pages. Support file ordering and the P0 page-order controls without adding the deferred full page organizer. Include keyboard move buttons alongside dragging. Copy pages without re-rendering; verify annotations and document-level form behavior through fixtures rather than assuming page copying preserves everything. Block cases the adapter cannot preserve correctly.

For images to PDF, support A4, Letter, original size, custom size, orientation, margins, and fit/fill. Convert dimensions to PDF points using 72 points per inch. Normalize image orientation, convert WebP to an embeddable image format, and disclose fill cropping in the preview. Embed JPEG directly when compatible with requested transformations; avoid needless re-encoding. Reopen output to verify page count and dimensions before offering export.

### Compression and merge then compress

Preserve mode starts with original bytes as a candidate, then tests only minimal-change strategies proven safe for the inspected document. Keep the original if a rewrite is larger or fails integrity checks. Do not market serialization alone as general mixed-content optimization.

Flatten mode requires explicit opt-in, including image-quality and text/link/form/signature warnings. Render pages sequentially, respecting page boxes and rotation; encode page images and rebuild the PDF at the same physical dimensions. Use a bounded resolution and quality ladder with a minimum quality policy calibrated against synthetic small-text and fine-detail fixtures. Retain only the best candidate and active working buffers. Image recompression does not guarantee acceptable human readability, so require final preview.

Evaluate final PDFs rather than estimating success from page-image bytes. Rank permitted feasible candidates by resolution and then quality, showing the applied settings. This is a practical quality heuristic, not a guarantee of perceptual optimality. If no candidate qualifies, return the best permitted result with “Target not met.”

Merge then compress passes the merged document through the same consent and inspection rules. Verify output page count equals the source total, and test actual sequence with distinctive page fixtures. Do not remove pages, annotations, or content to reach a target without the relevant explicit transformation consent.

## 6. Target size rules

Use one shared parser and evaluator for every tool. Presets use decimal bytes: 100 KB is 100,000 bytes; 1 MB is 1,000,000 bytes. Validate custom targets as positive safe integer byte counts after unit conversion, and explain rounding if fractional units are accepted.

Set `met` only when the final exported `Blob.size < targetBytes`, after metadata insertion and final serialization. Equality fails. Report actual bytes alongside formatted sizes, dimensions/page count, applied transformations, and warnings. Handle negative size reduction honestly if conversion increases size. Infeasible targets produce valid previewable results where possible and alternatives such as a larger target or explicitly stronger settings.

## 7. Offline and privacy controls

Precache a versioned allowlist of application assets, including lazy tool chunks, workers, fonts, and required rendering assets. Show “Ready offline” only once the complete MVP inventory is cached. Cache no user blobs, filenames, document-derived URLs, IndexedDB records, or localStorage document state. Handle incomplete installation and storage eviction with clear offline readiness messages.

Use a same-origin static deployment, bundled assets, and no third-party scripts or telemetry. Define a restrictive CSP, initially including `connect-src 'self'`, `worker-src 'self'`, `object-src 'none'`, and suitable blob allowances for local previews. Tighten directives against the production build and test every required API. Disable PDF scripting and automatic remote resource loading; do not make preview links or PDF actions fetch resources. External navigation must require a deliberate user action.

Separate legitimate requests for static assets from forbidden document transfers. In privacy tests, capture requests from the page, service worker, and processing workers. Assert methods, URLs, headers, and bodies match the static asset allowlist and contain no synthetic document markers or filenames. Exercise error and cancellation paths too. Offline tests alone cannot establish online privacy. Keep build artifacts and deployment logs free of test documents containing real personal data.

## 8. Delivery milestones

Estimates assume one experienced engineer working full time, with access to test devices and product feedback. They are planning ranges to revise after discovery; they exclude external store review time.

| Milestone | Work and dependencies | Exit evidence | Effort |
| --- | --- | --- | --- |
| M0 Discovery | Run the three gates; review dependencies, licenses, and browser capabilities. | Support matrix, benchmark report, fixture manifest, engine decisions, and published initial limits. | 3–5 days |
| M1 Foundation | After M0, establish workspace, CI, shell, input/export adapters, worker jobs, state machine, previews, security headers, and initial PWA caching. | A local file passes through a cancellable worker flow and exports offline; initial network assertions pass. | 5–7 days |
| M2 Image Toolkit | Build transformation pipeline, editing controls, metadata, and target search on M1. | Every IMG requirement passes supported-format fixtures and mobile interaction checks. | 7–10 days |
| M3 PDF Toolkit | Build inspection, order controls, merge, images to PDF, both compression modes, and merge then compress using M1 and M2. | Every P0 PDF requirement passes its supported corpus; preservation and consent rules are enforced. | 10–15 days |
| M4 Web release | Complete browser/device testing, accessibility, privacy, offline updates, documentation, and static deployment configuration. | All release gates below pass; static production artifact is ready to deploy. | 5–8 days |
| M5 Mobile and P1 | After web stability, add Capacitor shell, native pick/save/share, temporary-file cleanup, page tools, and ZIP export. | Android/iOS device tests, offline import/export, interrupted-job cleanup, privacy inspection, and store packages. | Re-estimate after native integration spike |
| M6 Advanced optimization | Evaluate corpus failures and demand; benchmark optional WASM/native adapters and licenses. | Measured preservation and quality improvements justify bundle and maintenance costs. | Separate discovery |

The initial web estimate is 30–45 engineering days. Additional PDF engine integration may increase this range. Implement dependency order as M0 → M1 → M2 → M3 → M4; avoid building compression UI around unproven preservation promises.

## 9. Verification and definition of done

Use synthetic, redistributable fixtures with expected properties. Include rotated pages, scans with fine detail, mixed PDF content, links, annotations, forms, signed structures, corrupt/encrypted documents, all EXIF orientations, transparent images, extreme dimensions, and deliberately infeasible targets. Signature fixtures must distinguish structural detection from cryptographic validity.

| Test layer | Required coverage |
| --- | --- |
| Unit | Decimal targets and equality boundary; physical-unit rounding; crop/rotation transforms; fit/fill placement; validation and cleanup ownership. |
| Engine integration | Decode exported images independently; verify signatures, dimensions, density metadata, and transparency backgrounds. Reopen PDFs for counts, boxes, order, text, annotations, and forms appropriate to the declared mode. |
| Browser workflows | Every P0 workflow, input errors, feature acknowledgements, preview/export agreement, cancellation, reset, repeated jobs, and impossible targets. |
| Offline and privacy | Fresh installation, complete caching, reload offline, every tool offline, missing assets, interrupted updates, cache eviction, and request interception during online processing. |
| Device and accessibility | Chromium, Firefox, and WebKit automation plus real Safari/iOS and Android Chrome. Touch crop/reorder, keyboard alternatives, focus, screen-reader labels, resource limits, responsiveness, and cancellation cleanup. |

Assign each PRD acceptance scenario and requirement ID to named tests in `docs/acceptance-matrix.md`. Define eligibility before measuring success so unsupported cases cannot be excluded merely because they failed. All supported P0 operations must meet the PRD's 95% valid-output metric, with 100% correctness for displayed target claims and page order, and zero forbidden transmissions. Manual visual checks cover readability that structural tests cannot prove.

Establish device-specific timing and working-memory budgets in M0 and enforce them in M4. Measure several consecutive jobs and cancellation cycles, allowing for nondeterministic garbage collection. On platforms without reliable memory telemetry, use repeated stress tests, allocation bounds, and real-device behavior rather than claiming precise memory measurements.

During M1, configure and document `npm ci`, `npm run dev`, `npm run build`, `npm run preview`, `npm run lint`, `npm run format:check`, `npm run typecheck`, `npm test`, and `npm run test:e2e` in README.md and AGENTS.md. CI should install from the lockfile, run checks, build, and execute browser tests against the production output. These commands are not runnable until their manifests and scripts are added.

Before launch, verify production HTTPS, security headers, offline asset sizes, provider limits and current terms, dependency licenses, and download behavior. Publish supported formats and limits, preservation restrictions, quality and density explanations, and the privacy policy. Keep the custom domain optional and record expected infrastructure expenses. Release only when a user can complete every supported P0 workflow offline and export a valid file with truthful size and quality feedback.

## 10. First implementation tasks

1. Create the synthetic fixture corpus and requirement-to-test matrix.
2. Prototype PDF feature inspection, merge fidelity, minimal-change compression, and explicit rasterization.
3. Prototype image orientation, density metadata, exact dimensions, and format detection across target browsers.
4. Benchmark representative phones; record limits, fallback decisions, and any changes needed to P0 scope.
5. Establish the workspace and a complete import → worker → preview → download flow, then implement the milestones above.
