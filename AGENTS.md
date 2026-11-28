# Repository Guidelines

## Project Structure

Locafold is an npm workspace with a React/TypeScript/Vite application in `apps/web`, worker-compatible image processing in `packages/image-engine`, and validation/size utilities in `packages/file-utils`. Browser tests live in `tests/e2e`; unit tests sit beside the engine or utility they exercise. Create PDF engine, UI, and mobile packages when they gain implementations. See README.md and implementation_plan.md for scope.

## Build and Development

Use Node 22 LTS (22.13 or later) and npm with the committed package-lock.json.

- `npm ci`: install locked dependencies.
- `npm run dev`: start Vite development.
- `npm run build`: type-check and build `dist/`.
- `npm run preview`: serve the production build locally.
- `npm run typecheck`: strict TypeScript checks.
- `npm run lint`: ESLint.
- `npm run format` / `npm run format:check`: format or check formatting.
- `npm test`: Vitest unit tests.
- `npm run test:e2e`: Playwright against a production build on port 4173. Install browser binaries first; see README.md.
- `npm run check`: lint, formatting, unit tests, type-check, and production build.

CI validates main and pull requests. Production deployment requires the Cloudflare project variable and secrets documented in README.md. Do not add a second deployment pipeline without updating that guide.

## Coding Style

Use strict TypeScript, descriptive names, React function components, and platform adapters around engine behavior. Prettier controls formatting; ESLint configuration is in eslint.config.js. Do not combine unrelated formatting changes with functional edits. Keep the UI responsive by running expensive operations in cancellable workers and limiting decoded surfaces.

## Testing

Add behavior-based regression coverage for engine changes. Test actual exported bytes and dimensions, not just option objects. Use synthetic fixtures. Keep size target equality a failure: success requires output bytes strictly below the decimal target. Verify privacy and offline behavior using the production build; service workers are disabled in development. Vite preview does not apply Cloudflare response headers, which need separate deployment checks.

## Security and Privacy

Never upload documents or send filenames, metadata, thumbnails, contents, or document-derived diagnostics to a service. Do not add document persistence, analytics, remote codecs, fonts, or third-party scripts. Cache only application assets. Revoke object URLs and terminate job workers after completion/cancellation/reset. No credentials belong in source or frontend environment variables. Keep .env files and local credentials out of version control.

## Commits and Pull Requests

Use concise imperative commit subjects. Explain purpose, behavior, validation, and material limitations. Include screenshots when available for interface changes. Do not describe incomplete PDF, crop, metadata, browser, or device support as completed MVP functionality.
