# rechnum

Monorepo for the rechnum platform: Angular (frontend), Spring Boot + Maven (backend), PostgreSQL, Redis. Deployment target: GCP (not deployed yet).
This is a greenfield project: always use the latest stable versions of frameworks and dependencies (verify, don't guess).

- The codebase is English only: code, comments, commit messages, PRs and docs.
- Architecture decisions live in `docs/adr/`. Read them before structural changes; record new decisions as ADRs.

## Git workflow

- `main` is protected: no direct pushes, no force-push. Every change lands through a Pull Request.
- Every new feature/fix gets its own branch off the latest `main`:
  - `feature/<short-name>`, `fix/<short-name>`, `chore/<short-name>`
- Commits are small and focused: one logical change per commit.
- Commit messages are short (one line, ideally under ~50 chars), imperative mood:
  - `Add invoice entity`, `Fix login redirect`, `Bump Angular to 22.x`
- Open the PR with `gh pr create`; the user merges it after checks pass.
- Claude never merges PRs; merging is done by the user only (enforced in `.claude/settings.json`).
