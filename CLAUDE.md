# rechnum

Monorepo for the rechnum platform: Angular (frontend), Spring Boot + Maven (backend), PostgreSQL, Redis. Deployment target: GCP (not deployed yet).
This is a greenfield project: always use the latest stable versions of frameworks and dependencies (verify, don't guess).

- The codebase is English only: code, comments, commit messages, PRs and docs.
- Architecture decisions live in `docs/adr/`. Read them before structural changes; record new decisions as ADRs.

## Layout and commands

- `backend/`: Spring Boot 4.1, Java 25 (JAVA_HOME must point to JDK 25), Maven wrapper. See `backend/CLAUDE.md`.
- `frontend/`: Angular 22, Tailwind CSS, no SSR. See `frontend/CLAUDE.md`.
- `compose.yaml`: local PostgreSQL 18, Redis 8 and Mailpit (catches outgoing email, UI at `localhost:8025`).
- `docs/adr/`: architecture decisions.

Run locally (Docker must be running):
- Backend: `cd backend && SPRING_PROFILES_ACTIVE=local ./mvnw spring-boot:run` (starts compose services automatically)
- Frontend: `cd frontend && npm start` (proxies `/api` to `localhost:8080`)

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
- Claude runs `/code-review high` on every PR it opens and pushes fixes for the valid findings to the same PR; `.claude/hooks/review-new-pr.sh` reminds it.
- CI (`.github/workflows/ci.yml`) runs backend and frontend checks on every PR; `CI OK` must be green. Run the same checks locally before pushing.
- CI also scans for secrets (gitleaks, exceptions in `.gitleaks.toml`), vulnerable dependencies (OSV-Scanner) and insecure code (Semgrep); the commands are in the `security` job and run locally with Docker.
- GitHub Actions are pinned to commit SHAs with the version in a comment.
- Claude never merges PRs; merging is done by the user only (enforced in `.claude/settings.json`).
