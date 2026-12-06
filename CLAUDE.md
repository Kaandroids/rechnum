# rechnum

Monorepo for the rechnum platform: Angular (frontend), Spring Boot + Maven (backend), PostgreSQL, Redis. Deployment target: GCP (not deployed yet).
This is a greenfield project: always use the latest stable versions of frameworks and dependencies (verify, don't guess).

- The codebase is English only: code, comments, commit messages, PRs and docs.
- Architecture decisions live in `docs/adr/`. Read them before structural changes; record new decisions as ADRs.

## Layout and commands

- `backend/`: Spring Boot 4.2, Java 25 (JAVA_HOME must point to JDK 25), Maven wrapper. See `backend/CLAUDE.md`.
- `frontend/`: Angular 22, Tailwind CSS, no SSR. See `frontend/CLAUDE.md`.
- `compose.yaml`: local PostgreSQL 18 with pgvector, Redis 8, Mailpit (catches outgoing email, UI at `localhost:8025`) and fake-gcs-server (Cloud Storage for document originals, in memory).
- `docs/adr/`: architecture decisions.
- Diagrams of the architecture and the main flows: listed in `docs/README.md`, which also says when they change.

Run locally (Docker must be running):
- Backend: `cd backend && SPRING_PROFILES_ACTIVE=local ./mvnw spring-boot:run` (starts compose services automatically)
- Frontend: `cd frontend && npm start` (proxies `/api` to `localhost:8080`)

## Design principles

- Reuse before writing: search for an existing helper, component or pattern first.
- No abstraction for one caller, no option nobody passes, no layer that only forwards.
- One source of truth: derive what can be derived (a `computed`, a query) instead of keeping copies
  in step by hand.
- Fail visibly: an error is handled, shown or rethrown; an empty `catch` needs a comment saying why.
- Async work assumes the world changed meanwhile: answers can arrive after a sign-out, an
  organization switch or the component's end, and must not be applied then.
- Tests check behaviour the way users or callers meet it; a test that still passes with the code
  broken does not count.

## New screens

- A new screen, or a visible change to a screen, is agreed as a clickable prototype on the design canvas (a Claude artifact) before it is built (ADR 0033): its states (at least filled, empty, loading, failed and long text) and role differences, on desktop and phone, with German texts. The product owner (the user) agrees there, and the screen's issue links the agreed prototype and its version.
- Then it is built for real, against the real backend. Its pull request shows screenshots of the real screen's states on desktop and phone, and on phone in German, for each role the prototype shows differently, and names any difference from the prototype; it is not ready to merge until the product owner agrees that it matches. Every state is covered by component tests (`frontend/CLAUDE.md`). How: ADR 0033.

## Code comments

- Explain why, not what. If code needs a comment to explain what it does, improve the naming instead.
- Always document business rules and legal requirements (GoBD, GDPR) at the code that enforces them.
- Javadoc for the public API of modules, not for every class or getter.
- No commented-out code and no ownerless TODOs: use `TODO(#<issue>): ...` or don't write it.

## Git workflow

- `main` is protected: no direct pushes, no force-push. Every change lands through a Pull Request.
- Every new feature/fix gets its own branch off the latest `main`:
  - `feature/<short-name>`, `fix/<short-name>`, `chore/<short-name>`
- Commits are small and focused: one concern per commit (production code, tests, config and build files go in separate commits).
- Commit messages and PR titles follow Conventional Commits: `<type>(<scope>): <summary>`, short, imperative, lowercase summary.
  - Types: `feat`, `fix`, `docs`, `test`, `refactor`, `build`, `ci`, `chore`
  - Scopes: `backend`, `frontend`, `infra`, `adr` (omit for repo-wide changes)
  - Examples: `feat(backend): add user registration endpoint`, `fix(frontend): show error when login fails`
  - Add a body only when the reason for a change is not obvious from the summary.
- Open the PR with `gh pr create`; the user merges it after checks pass.
- Claude reviews every PR it opens with the `review-pr` skill (`.claude/skills/`): `/code-review high` for correctness, plus the `review-security` and `review-accessibility` lanes where the change needs them. It pushes fixes for the valid findings to the same PR and reports them in the chat; `.claude/hooks/review-new-pr.sh` starts it.
- CI (`.github/workflows/ci.yml`) runs backend and frontend checks on every PR; `CI OK` must be green. Run the same checks locally before pushing.
- CI also scans for secrets (gitleaks, exceptions in `.gitleaks.toml`), vulnerable dependencies (OSV-Scanner) and insecure code (Semgrep); the commands are in the `security` job and run locally with Docker.
- GitHub Actions are pinned to commit SHAs with the version in a comment.
- Claude never merges PRs; merging is done by the user only (enforced in `.claude/settings.json`).
