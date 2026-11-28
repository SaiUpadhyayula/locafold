# Locafold

Live app: [locafold.pages.dev](https://locafold.pages.dev/).

Local file tools built with React, TypeScript, and Vite. Files are processed in browser memory, with no uploads, accounts, document storage, or third-party scripts.

## Current implementation

This implements the web foundation, initial Image Toolkit, and initial PDF merge and compression workflows; it is not the completed PRD MVP.

- Image import with signature checks and conservative allocation limits.
- Worker-based JPEG, PNG, and WebP conversion, resizing, rotation, flipping, and numeric percentage cropping.
- Optional decimal size targets with bounded quality search and explicitly permitted downscaling. Success requires actual output bytes to be strictly below the target.
- Source and output previews, local downloads, progress, cancellation, reset, and temporary resource cleanup.
- PDF import and feature inspection, file/page ordering, worker-based merging, bounded page previews, and local PDF downloads. Unsupported preservation cases are blocked.
- PDF compression with decimal targets, lossless compaction, supported embedded-image recompression, quality levels, opt-in downscaling, signature protection, previews, cancellation, and offline execution. See [compression support](docs/pdf-compression.md).
- Production service worker that caches only an explicit list of application assets, including processing workers and PDF rendering assets.
- GitHub Actions for validation, browser tests, build artifacts, and opt-in Cloudflare Pages deployment.

Merge-then-compress and images-to-PDF remain planned. PDF compression currently supports a conservative subset of embedded image formats and leaves unsupported images unchanged; some targets cannot be reached. PDF merge copies original pages and scanned-image streams without rasterizing or re-encoding. Empty form containers and unused objects do not block merging. When detected features need changes, explicit acknowledgement permits read-only form appearances and removal of document-level structure and link/action behavior; digital signature validity is not retained. Encrypted files, XFA forms, optional layers, and unsupported appearances remain blocked. Large scan images can still be merged when they exceed the preview limit. See the [PDF support matrix](docs/pdf-support.md) for limits and evidence. Interactive crop handles/presets, complete image metadata handling, mm/cm/in controls, advanced codecs, and native mobile packaging remain outstanding. Millimeter/DPI input currently computes pixels only; it does not write custom density metadata. PNG compression uses lossless browser encoding; quality controls do not reduce PNG size.

Initial image limits are 20 MB input, 24 megapixels decoded/output, and 10,000 pixels per side. These are conservative configuration values awaiting real-device benchmarks. Animated PNG/WebP inputs are rejected. Main-thread decoding for initial preview and worker processing both require `createImageBitmap`; processing also requires `OffscreenCanvas`. Unsupported APIs produce errors. Browser verification and memory benchmarking are release gates.

See [the PRD](localfile_tools_prd.md), [implementation plan](implementation_plan.md), and [acceptance matrix](docs/acceptance-matrix.md).

## Local development

Use Node.js 22 LTS (22.13 or later) and npm. The lockfile is committed; CI uses Node 22.

```sh
nvm use
npm ci
npm run dev
```

| Command                | Purpose                                                   |
| ---------------------- | --------------------------------------------------------- |
| `npm run dev`          | Start local development on loopback                       |
| `npm run build`        | Type-check and build the static site into `dist/`         |
| `npm run preview`      | Serve the production build locally                        |
| `npm run typecheck`    | Strict TypeScript validation                              |
| `npm run lint`         | ESLint checks                                             |
| `npm run format`       | Format source and configuration                           |
| `npm run format:check` | Verify formatting                                         |
| `npm test`             | Unit and validation regression tests                      |
| `npm run test:e2e`     | Playwright browser workflows against the production build |
| `npm run check`        | Lint, format check, unit tests, type-check, and build     |

For browser tests:

```sh
npm run build
npx playwright install chromium firefox webkit
npm run test:e2e
```

For an already installed Chrome, run `PLAYWRIGHT_CHROME_CHANNEL=chrome npm run test:e2e`. Full CI covers Chromium, Firefox, and WebKit. The preview server uses port 4173. Development mode does not install the service worker; test offline behavior against the production build on localhost or HTTPS.

## Cloudflare Pages deployment

The GitHub Actions workflow is the build and deployment authority. It validates pull requests and main, runs browser tests, then uploads the exact verified `dist/` artifact. Main deploys that artifact to Cloudflare; pull requests never receive deployment secrets. The workflow reports a setup notice and skips deployment until the project variable is configured.

1. Create a **Pages Direct Upload** project in your Cloudflare account, with production branch `main`. Use `locafold` if available, or another project name. Wrangler can create it using `npx wrangler pages project create locafold --production-branch main` after you authenticate locally. Do not enable a second Cloudflare Git build pipeline for this workflow.
2. Create a Cloudflare API token restricted to the intended account with **Account → Cloudflare Pages → Edit** permission.
3. In GitHub repository **Settings → Secrets and variables → Actions**, add:

   | Kind                | Name                       | Value                      |
   | ------------------- | -------------------------- | -------------------------- |
   | Repository secret   | `CLOUDFLARE_API_TOKEN`     | Scoped Cloudflare token    |
   | Repository secret   | `CLOUDFLARE_ACCOUNT_ID`    | Your Cloudflare account ID |
   | Repository variable | `CLOUDFLARE_PAGES_PROJECT` | Exact Pages project name   |

4. Push to `main`, or run **CI and Cloudflare Pages** manually from Actions. Its `production` environment records the returned deployment URL. The deployment job fails if the project variable is set but credentials are missing or invalid.
5. Verify the live URL's security headers, download behavior, and offline readiness. Wait for “Ready offline,” disconnect, reload, and process an image. Set branch protection to require **Verify and build** after its first successful run.

No frontend environment variables or application secrets are needed. Keep Cloudflare credentials in GitHub secrets; never put them in source, Vite variables, or client bundles. `apps/web/public/_headers` supplies CSP and other response headers on Pages; Vite preview does not apply that file, so production header verification is a separate deployment check. A custom domain can be added later in the Pages dashboard.

The workflow uses Cloudflare's supported Direct Upload approach. See [Cloudflare CI deployment](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/) and [Pages headers](https://developers.cloudflare.com/pages/configuration/headers/).

## Offline and privacy behavior

Documents remain in transient browser memory. Closing the tab or choosing Start over releases application references; downloads remain wherever the user saves them. No filenames or content are written to localStorage, IndexedDB, or the service-worker cache. Application asset requests still reach the static host.

The service worker precaches the full production asset inventory atomically. It handles only same-origin GETs for allowlisted paths without query strings. It never handles blob URLs or writes arbitrary responses to the cache. Updates wait for existing tabs to close, avoiding forced reloads during editing. If browser storage is evicted, offline readiness can be lost; reconnect and reload to restore missing assets. The ready indicator verifies cache entries when the page starts, not continuously while browser storage changes.

The browser tests inspect network traffic, export dimensions and MIME type, infeasible targets, crop pixels, cancellation/reset, offline processing, and cache contents using generated fixtures. Real personal documents must not be committed as test fixtures.

## Workspace layout

- `apps/web`: interface, worker entry point, static assets, offline build plugin.
- `packages/image-engine`: platform-independent image options/results and worker-compatible processing.
- `packages/file-utils`: signatures, dimension limits, decimal targets, physical-unit calculations.
- `tests/e2e`: browser export, privacy, offline, and workflow checks.
- `.github/workflows/ci.yml`: validation and deployment pipeline.

The esbuild override pins a version available for reproducible initial setup in this environment. Review it alongside Vite upgrades. Run a dependency advisory audit with registry access before release; no remote audit has been completed in the restricted setup session.
