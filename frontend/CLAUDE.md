# Frontend

- Dev server: `npm start` (proxies `/api` to the backend on `localhost:8080`).
- Build: `npm run build` · tests: `npm test` (Vitest) · lint: `npm run lint` (angular-eslint).
- Format: `npm run format` / check: `npm run format:check` (Prettier).
- Standalone components and signals; no NgModules.
- Call the backend only through relative `/api` URLs; no environment-specific config (ADR 0005).
- The API client in `src/app/api` is generated from `backend/openapi.yaml` before every start, build and test (`npm run generate:api`, needs Java). It is not committed; never edit it (ADR 0002).
