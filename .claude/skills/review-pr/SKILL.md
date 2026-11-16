---
name: review-pr
description: Reviews a pull request in up to four independent lanes (correctness with /code-review, rechnum security, accessibility, diagrams), fixes the valid findings on the same pull request and reports to the user in the chat. Runs after every new pull request through .claude/hooks/review-new-pr.sh, or when asked to review a pull request. Takes the pull request number or URL.
---

# Review a pull request

Review pull request `$ARGUMENTS`, fix what is valid and report in the chat. Never post on GitHub:
comments there need the user's go-ahead.

## 1. Pick the lanes

`$ARGUMENTS` is a pull request number or URL; take the number `<number>` from it and use that
everywhere below. Run `gh pr diff <number> --name-only` and choose:

| Lane | Runs when |
|------|-----------|
| Correctness: `/code-review high <number>` | always: skills and CLAUDE.md files are Markdown that steers behaviour |
| Security: the `review-security` skill | anything under `backend/` or `.github/`; frontend code under `frontend/src/app/` (it calls the API and holds account and organization state), `frontend/package.json` or the proxy config; `compose.yaml`; Claude's guardrails in `.claude/` (hooks, settings, skills); `.gitleaks.toml` |
| Accessibility: the `review-accessibility` skill | components, templates and styles under `frontend/src/`, everything in `frontend/src/app/ui/` (focus, tones and button styles live in files without a template), and `frontend/src/locale/` |
| Docs: a subagent with the prompt below | anything under `backend/src/main/`, `frontend/src/app/`, `compose.yaml` or `docs/` |

A gallery pull request skips Security and Docs: one that changes only the gallery
(`frontend/src/app/mock-ui/`), views of screens not yet wired to the backend, their states and
specs, `frontend/src/app/ui/` and `frontend/src/locale/` (ADR 0029). Such a screen calls no API and
holds no session, so the two lanes start with the pull request that wires it. A change anywhere else,
such as a container, a service or `auth/`, runs the lanes as the table says.

The Docs lane's prompt, with the number filled in:

> Check pull request `<number>` against the diagrams that `docs/README.md` lists. Report as a
> finding (`file`, `line`, `summary`, `failure_scenario`, `fix`): a change to what a diagram shows
> (an endpoint, a step, a status, a state, a rule, a part of the architecture) without an update to
> it; a new flow with several steps or parties, or new states, without a diagram; a file in
> `docs/flows/` that `docs/README.md` does not list; and a changed diagram that does not render
> (`node .claude/skills/review-pr/render-diagrams.mjs <files>`). Do not change any files.

## 2. Start them in parallel

In one message: invoke the `code-review` skill with `high <number>`, and start one subagent per
other lane whose prompt only says to run its skill on the pull request number (the Docs lane gets
its prompt above). Do not pass your
own view of the change: the lanes must not lean on each other or on you. Wait for all of them.

## 3. Check every finding

Read the code behind each finding before acting on it:

- Only the pull request's diff counts. Uncommitted changes in the working tree are the user's own
  and not part of it; drop findings about them, but not about the same files where the pull
  request changes them.
- Drop findings the code already handles, findings about code the pull request neither changes
  nor affects, and repeats; merge two lanes' findings about the same thing.
- Judge each against the ADRs and CLAUDE.md files. A finding that asks for something an ADR or the
  user decided against is declined with that reason.
- Decline, with a reason, what would need rewriting pushed commits (no force-push) or belongs in
  another issue; name the issue.
- Docs findings point at diagrams outside the diff on purpose: a diagram the change made outdated
  counts as affected.

All lanes return findings in the same shape (`file`, `line`, `summary`, `failure_scenario`, and
`fix` from the project lanes) and none of them rates them. Rate every finding you fix or decline
here (dropped ones are not reported), on one scale for every lane. Rate by the harm, then go one row
down when it needs the victim's help or a rare condition:

| Severity | Meaning | For example |
|----------|---------|-------------|
| **High** | Harm to data or people in normal use, or by an attacker on their own | another tenant's or user's data reachable; a record lost, wrong or forged; an account taken over; a flow broken; a task that cannot be done with the keyboard, a screen reader or zoom |
| **Medium** | Harm in a plausible case | a user hits it with an unusual but ordinary step; misuse needs the victim's help, such as clicking a crafted link; a task needs real effort with assistive technology |
| **Low** | Rare, cosmetic or maintenance | an edge case few meet; a misleading comment; a rule that will drift |

## 4. Fix the valid ones

Work on the pull request's branch: `gh pr checkout <number>` first, so fixes never land on `main`
or another pull request. Uncommitted local changes stay out of the commits.

- One concern per commit; production code, tests and config in separate commits (CLAUDE.md).
- For every fix in code, a test that fails without it: break the fix on purpose, see the test
  fail, restore it. A fix to a hook, workflow or config is checked by running it on a sample
  input; a fix to Markdown needs no test, but every diagram a fix changes is rendered with
  `node .claude/skills/review-pr/render-diagrams.mjs <files>`. Say in the report how each fix was
  verified.
- Run the same checks as CI (`.github/workflows/ci.yml`) for the parts that changed, judged by
  exit code:
  - backend: `./mvnw verify` (JDK 25);
  - frontend: `npm run format:check`, `npm run lint`, `npx ng test --watch=false`,
    `npx ng build`, then `npm run i18n:extract` with `git diff --exit-code -- src/locale` and
    `npm run i18n:check`. If `backend/openapi.yaml` changed, run `npm run generate:api` first: the
    `npx` commands use the client as it is. Avoid `npm test` and `npm run build` while the user's
    dev server runs; they regenerate the client under it.
- Push to the same branch. Look at UI changes in a browser when the change is visible.

## 5. Wait for CI

The local checks do not run everything CI does (the secret, dependency and Semgrep scans, the API
compatibility check). After the last push, wait for CI on that commit:
`gh pr checks <number> --watch`, in the background while you do other work.

When a job fails, read why: `gh run view <run id> --log-failed`.

- Caused by the pull request: fix it like a finding (step 4), push and wait again. After three
  failed rounds, stop and report what is still failing.
- Not caused by it, such as a runner or network failure: rerun the failed jobs once with
  `gh run rerun <run id> --failed`. An advisory published for a dependency the pull request did
  not touch goes into the report, not into a fix.
- Never make CI pass by weakening it: no skipped or deleted tests, no new exceptions in
  `.gitleaks.toml` or `osv-scanner.toml`, no lowered Semgrep rules, unless the user agrees.

## 6. Report in the chat

In the user's language, short:

```
PR #<n> review: <lanes run>, <k> findings → <f> fixed, <d> declined
| # | Lane | Severity | Finding | Outcome |
|---|------|----------|---------|---------|
| 1 | Security | High | <one line> | Fixed (<short sha>) |
| 2 | Accessibility | Medium | <one line> | Declined: <reason> |
Checks: <which ran locally, with results> · CI: <result> · <link to the pull request>
```

Call the pull request ready to merge only when `CI OK` passed.

Name the mutation checks that caught each fix, and anything not verified. Do not review again
after the fixes unless the user asks.
