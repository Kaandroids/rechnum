# Frontend

- Dev server: `npm start` (proxies `/api` to the backend on `localhost:8080`).
- Build: `npm run build` · tests: `npm test` (Vitest) · lint: `npm run lint` (angular-eslint).
- Format: `npm run format` / check: `npm run format:check` (Prettier).
- Standalone components and signals; no NgModules.
- UI components live in `src/app/ui` (`ui-*`, `uiButton`, `uiInput`); feature code uses them instead of styling native elements itself. Preview: `localhost:4200/ui-preview` (development builds only).
- Styling: Tailwind utilities with the design tokens in `src/styles.css` only; no raw colors, sizes or fonts (ADR 0014). Tailwind's default palette is disabled.
- Fonts and other assets are bundled, never loaded from third-party CDNs such as Google Fonts (GDPR).
- Call the backend only through relative `/api` URLs; no environment-specific config (ADR 0005).
- The API client in `src/app/api` is generated from `backend/openapi.yaml` before every start, build and test (`npm run generate:api`, needs Java). It is not committed; never edit it (ADR 0002).
