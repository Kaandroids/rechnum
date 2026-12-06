# Frontend

- Dev server: `npm start` (English, the source locale) or `npm run start:de` (German); proxies `/api` to the backend on `localhost:8080`.
- Build: `npm run build` · tests: `npm test` (Vitest) · lint: `npm run lint` (angular-eslint).
- Coverage: `npm test -- --watch=false --coverage` fails below 90 % of lines, statements, branches or functions, as CI does (ADR 0037). Every file in `src/app` counts, also one no test loads. The threshold is over all tests: a run of some of them with coverage fails on it.
- Format: `npm run format` / check: `npm run format:check` (Prettier).
- Standalone components and signals; no NgModules.
- UI components live in `src/app/ui` (`ui-*`, `uiButton`, `uiInput`); feature code uses them instead of styling native elements itself. Preview: `localhost:4200/ui-preview` (development builds only).
- A screen's component tests cover each of its states, at least filled, empty, loading, failed and long text, with the HTTP testing controller (ADR 0033). Its German texts are those agreed in its prototype.
- Dependencies point inward: `ui/` never imports feature code, and features use each other only through their services, not their components' internals.
- Accessibility: WCAG 2.2 AA. Every control works with the keyboard and has a name; focus never falls back to `<body>`; overlays trap focus and return it.
- Styling: Tailwind utilities with the design tokens in `src/styles.css` only; no raw colors, sizes or fonts (ADR 0014). Tailwind's default palette is disabled.
- Fonts and other assets are bundled, never loaded from third-party CDNs such as Google Fonts (GDPR).
- Call the backend only through relative `/api` URLs; no environment-specific config (ADR 0005).
- The API client in `src/app/api` is generated from `backend/openapi.yaml` before every start, build and test (`npm run generate:api`, needs Java). It is not committed; never edit it (ADR 0002). The generator JAR is checked against a pinned SHA-256: a new version in `openapitools.json` needs its checksum in `scripts/verify-generator.mjs`.
- Texts (ADR 0014): write them in English with `i18n` attributes or `$localize`; German UI uses the formal "Sie". After changing texts, run `npm run i18n:extract`, add the German `<target>` in `src/locale/messages.de.xlf` and set the segment's `state="translated"`; `npm run i18n:check` fails otherwise. Use Angular's generated message ids, so a changed English text needs a new translation.
- Dependency overrides in `package.json` (no comments possible there): `vite` because `@angular/build` pins a vulnerable version; `basic-ftp` because the only fixed releases are 6.x while `get-uri` (openapi-generator CLI proxy support) asks for 5.x; `glob`, for the openapi-generator CLI only, because it pins 14.0.4 exactly, which has a known vulnerability fixed in 14.0.6. Remove each once its consumer accepts a fixed version. Advisories that cannot be reached here go in `frontend/osv-scanner.toml` (create it when needed) with a reason and an `ignoreUntil` date instead of forcing a new major version.
