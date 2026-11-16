# Frontend

- Dev server: `npm start` (English, the source locale) or `npm run start:de` (German); proxies `/api` to the backend on `localhost:8080`.
- Build: `npm run build` · tests: `npm test` (Vitest) · lint: `npm run lint` (angular-eslint).
- Format: `npm run format` / check: `npm run format:check` (Prettier).
- Standalone components and signals; no NgModules.
- UI components live in `src/app/ui` (`ui-*`, `uiButton`, `uiInput`); feature code uses them instead of styling native elements itself. Preview: `localhost:4200/ui-preview` (development builds only).
- Mock mode (ADR 0032, built in #274): `npm run start:mock` / `start:mock:de` run the app on `127.0.0.1:4300` / `4301` against Mock Service Worker, never `localhost`, so it shares no cookies or storage with the real app. Fake data lives in `src/mocks/`, typed with the generated client; the fake user, and so the role, is chosen with the email address at sign-in.
- Each new screen, and an older one when it next changes visibly, has fake answers for its states: filled (no scenario), empty (`?scenario=empty`), loading (`slow`), failed (`failed`) and long text (`long`). Its tests cover the same states with the HTTP testing controller; they never use the fake answers.
- A new screen's route and navigation entry stay in the mock-only routes until it is agreed and its backend exists. Drafts of endpoints not built yet go in `src/mocks/draft/`, are imported only from the mock-only routes and the code they register, and are deleted when the backend brings the endpoint. Nothing of it reaches another build.
- Dependencies point inward: `ui/` never imports feature code, and features use each other only through their services, not their components' internals.
- Accessibility: WCAG 2.2 AA. Every control works with the keyboard and has a name; focus never falls back to `<body>`; overlays trap focus and return it.
- Styling: Tailwind utilities with the design tokens in `src/styles.css` only; no raw colors, sizes or fonts (ADR 0014). Tailwind's default palette is disabled.
- Fonts and other assets are bundled, never loaded from third-party CDNs such as Google Fonts (GDPR).
- Call the backend only through relative `/api` URLs; no environment-specific config (ADR 0005).
- The API client in `src/app/api` is generated from `backend/openapi.yaml` before every start, build and test (`npm run generate:api`, needs Java). It is not committed; never edit it (ADR 0002); the only hand-written API code is a draft in `src/mocks/draft/` (ADR 0032). The generator JAR is checked against a pinned SHA-256: a new version in `openapitools.json` needs its checksum in `scripts/verify-generator.mjs`.
- Texts (ADR 0014): write them in English with `i18n` attributes or `$localize`; German UI uses the formal "Sie". After changing texts, run `npm run i18n:extract`, add the German `<target>` in `src/locale/messages.de.xlf` and set the segment's `state="translated"`; `npm run i18n:check` fails otherwise. Use Angular's generated message ids, so a changed English text needs a new translation.
- Dependency overrides in `package.json` (no comments possible there): `vite` because `@angular/build` pins a vulnerable version; `basic-ftp` because the only fixed releases are 6.x while `get-uri` (openapi-generator CLI proxy support) asks for 5.x. Remove each once its consumer accepts a fixed version. Advisories that cannot be reached here go in `osv-scanner.toml` with a reason and an `ignoreUntil` date instead of forcing a new major version.
