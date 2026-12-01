<h1 align="center">rechnum</h1>

<p align="center">
  Invoice analysis for German businesses and their tax advisors:<br>
  AI reads the documents, rules check them, people decide.
</p>

<p align="center">
  <a href="https://github.com/Kaandroids/rechnum/actions/workflows/ci.yml"><img src="https://github.com/Kaandroids/rechnum/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
  <img src="https://img.shields.io/badge/coverage-%E2%89%A5%2090%25%20gate-brightgreen" alt="Coverage gate of 90 %">
  <img src="https://img.shields.io/badge/Java-25-007396?logo=openjdk&logoColor=white" alt="Java 25">
  <img src="https://img.shields.io/badge/Spring%20Boot-4.1-6DB33F?logo=springboot&logoColor=white" alt="Spring Boot 4.1">
  <img src="https://img.shields.io/badge/Angular-22-DD0031?logo=angular&logoColor=white" alt="Angular 22">
  <img src="https://img.shields.io/badge/PostgreSQL-18-4169E1?logo=postgresql&logoColor=white" alt="PostgreSQL 18">
  <img src="https://img.shields.io/badge/Gemini-Google%20Cloud%20EU-8E75B2?logo=googlegemini&logoColor=white" alt="Gemini on Google Cloud, EU">
  <img src="https://img.shields.io/badge/GoBD%20%C2%B7%20GDPR-by%20design-0F1B2D" alt="GoBD and GDPR by design">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
</p>

<p align="center">
  <img src="docs/media/invoice-window.jpg" width="860" alt="An invoice beside its document: the positions with their accounts and booking keys, one asking for a look, its line highlighted on the page">
</p>

<table align="center">
  <tr>
    <td><img src="docs/media/inbox.jpg" width="420" alt="The inbox: uploaded documents, each with the invoice the analysis made of it"></td>
    <td><img src="docs/media/invoices.jpg" width="420" alt="The invoices: sender, number, tax case, due date, amount and status"></td>
  </tr>
  <tr>
    <td align="center">The inbox</td>
    <td align="center">The invoices</td>
  </tr>
</table>

rechnum turns the documents a business receives into invoices its tax advisor can trust. A document is uploaded, the analysis reads it with Gemini, deterministic checks test every value, and the invoice is recorded with how certain each value is, why a value is doubtful and where it stands on the page. Each position gets an account of the organization's chart of accounts (SKR03 for now) and a booking key. Organizations own their data; tax advisors work on it within a mandate. Data stays in the EU, and GoBD and GDPR shape the design.

> **Status:** in active development, not deployed yet (target: Google Cloud Run, set up with Terraform in #86). The application runs locally with Docker. The screenshots show generated sample documents.

## What it does

- **Accounts and organizations:** sign-up, sign-in, password reset; organizations with members, roles and invitations.
- **Documents:** upload, warnings about possible duplicates, a trash; originals kept in Cloud Storage.
- **Invoices from documents:** each document is analysed and becomes an invoice that is ready or asks for action. People correct what was read, enter an invoice by hand when the analysis cannot read a document, and mark invoices as checked.
- **Account assignment:** each position gets an account of the organization's chart of accounts and a DATEV booking key, with the reason and the accounts considered; accounts people chose for similar positions of a supplier are offered again. How: [docs/flows/account-assignment.md](docs/flows/account-assignment.md) (ADR 0053, 0054, 0056, 0057).
- **Audit log:** every change, by a person or the analysis, can be read, checked and exported.

Next: a readable audit log for the bookkeeping entries, conditions for the check that each organization sets (#492), and further checks of recorded invoices in the second pipeline.

## Highlights

- **AI that explains itself.** Every value the model read carries its confidence, its doubts and its place on the page, which the invoice screen highlights. The organization's thresholds mark what is doubtful; only certain findings (a value the law requires that is missing, a value that cannot be read, amounts that do not add up) ask a person to act, and nothing is decided silently (ADR 0039, 0041, 0062).
- **Rules around the model, not instead of it.** Three model calls read a document, wrapped by deterministic steps: opening the PDF safely, normalising dates, amounts and IBANs, finding each value in the page's text, checking that net, tax and gross add up and that the positions make them, spotting the same invoice uploaded twice and deriving the tax case with its reasons (ADR 0047, 0050, 0052).
- **A second pipeline for the bookkeeping.** A recorded invoice's positions are described in a model call, embedded, and matched against the organization's chart of accounts and the accounts people chose before for that supplier; a last model call chooses among those candidates with a reason, and the booking key follows by rule. A position without an account it can be booked to asks a person, and the invoice cannot be marked as checked before (ADR 0053, 0054, 0056).
- **Reproducible AI.** Every model call is recorded with its prompt version. Tests and local runs answer from recorded answers for generated sample documents, so CI never calls Google and a prompt change shows its effect as a diff (ADR 0038, 0039).
- **Tenant isolation in two layers.** One schema, `tenant_id` on every row, enforced by Hibernate and by PostgreSQL row-level security under a role that cannot bypass it; a test fails for any table that is not covered (ADR 0003, 0020).
- **An audit log that proves itself.** Every change to an organization's data writes a hash-chained entry in the same transaction, and the chain can be checked and exported from the app. Invoice values appear only as salted hashes, so the log proves what was recorded without keeping personal data longer than the document (ADR 0004, 0016, 0027, 0028, 0042).
- **Decisions on record.** Architecture decision records explain what was decided and why; new screens are agreed as clickable prototypes before they are built (ADR 0033).
- **Security in CI.** Secret scanning, dependency advisories, static analysis and a check against breaking API changes run on every pull request, next to the tests and a 90 % coverage gate.

## How a document becomes an invoice

```mermaid
flowchart TD
    upload([PDF uploaded]) --> inspect[Open the file<br/>pages, text, limits]
    inspect --> callA[Call A<br/>kind, sender, recipient, number, dates]
    callA --> gate{An invoice?}
    gate -- "no, or several documents" --> person([A person decides,<br/>and may take it as an invoice])
    gate -- yes --> normalise[Normalise call A's values]
    normalise --> repeat{Seen before?}
    repeat -- yes --> person
    repeat -- no --> callB[Call B<br/>amounts, payment terms, tax notes, supply]
    callB --> normaliseB[Normalise call B's values<br/>compute what follows, derive the tax case]
    normaliseB --> callC[Call C<br/>positions, item line by item line]
    callC --> normaliseC[Normalise the positions<br/>compute missing line amounts]
    normaliseC --> locate[Locate each value on the page]
    locate --> assess[Check sums, rates, dates and required values,<br/>mark values below the thresholds]
    assess --> invoice([Invoice recorded: analysed, or action needed<br/>for a missing, unreadable or not adding up value])
    classDef model fill:#fff4e5,stroke:#b45309,color:#3b2100
    class callA,callB,callC model
```

Model calls are orange; every other step is code. Each step is versioned and records its output, so a run can be traced and continued where it stopped. The full, generated flow: [docs/flows/analysis.md](docs/flows/analysis.md).

## Architecture

```mermaid
flowchart LR
    browser["Angular SPA"]
    subgraph gcp["Google Cloud (planned)"]
        api["Spring Boot<br/>modular monolith, Cloud Run"]
        db[("PostgreSQL<br/>data, audit log, analysis queue")]
        redis[("Redis<br/>rate limits, revoked sessions")]
        gcs[("Cloud Storage<br/>document originals")]
        model["Gemini<br/>EU location"]
    end
    mail["Mail server (SMTP)"]
    browser -- "/api, JSON" --> api
    api -- "row-level security per tenant" --> db
    api --> redis
    api --> gcs
    api -- "PDF or text, prompt, schema; texts to embed" --> model
    api -- "links and notices" --> mail
```

- **Modular monolith** (ADR 0001): one Spring Boot application split into feature modules (`identity`, `organization`, `document`, `analysis`, `invoice`, `audit`, ...) that use each other only through their public API, checked by Spring Modulith.
- **Authentication** (ADR 0006, 0008–0012): own JWTs; a short-lived access token in memory, a rotating refresh token in an HttpOnly cookie, sessions revocable through Redis.
- **API contract** (ADR 0002): the backend generates the OpenAPI spec, the frontend client is generated from it, and CI rejects breaking changes.
- **Frontend** (ADR 0014): Angular with its own UI components on Tailwind design tokens, English source texts with a German translation.

More: [architecture](docs/architecture.md) · [all diagrams](docs/README.md) · [decisions](docs/adr/README.md) · [product definition](docs/product/product-definition.md)

## Tech stack

| Area     | Technology                                                                   |
| -------- | ---------------------------------------------------------------------------- |
| Backend  | Java 25, Spring Boot 4.1, Spring Modulith, Hibernate, Flyway, PDFBox, Maven  |
| Frontend | Angular 22 (signals, no SSR), Tailwind CSS, PDF.js, generated OpenAPI client |
| Data     | PostgreSQL 18 with row-level security, Redis 8, Google Cloud Storage         |
| AI       | Gemini on Google Cloud (EU), recorded answers in tests                       |
| Quality  | JUnit, Testcontainers, Vitest, ESLint, Prettier, Spotless, JaCoCo            |
| Security | gitleaks, OSV-Scanner, Semgrep, oasdiff                                      |

## Getting started

Prerequisites: Docker, JDK 25 (`JAVA_HOME` pointing to it), Node.js 24, and Python 3.9 or later for the sample documents; for the real model also the gcloud CLI (below).

```bash
# Backend: starts PostgreSQL, Redis, Mailpit and fake-gcs-server through Docker Compose, then the API on :8080
cd backend
SPRING_PROFILES_ACTIVE=local ./mvnw spring-boot:run

# Frontend: on :4200, proxies /api to the backend
cd frontend
npm ci
npm start          # English (source texts)
npm run start:de   # German
```

Then open http://localhost:4200/sign-up. Emails (registration and reset links) arrive in Mailpit at http://localhost:8025. The UI components are shown at http://localhost:4200/ui-preview (development builds only).

To see an analysis, generate the sample documents and upload some of them: invoices with cash discounts, reverse charge, wrong sums, a mistyped IBAN, and files that are no invoice at all. Locally the model answers from recordings, so any other file fails its analysis at once.

```bash
python3 tools/sample-documents/generate.py   # writes them to tools/sample-documents/out/
```

What each sample is for: [tools/sample-documents](tools/sample-documents/README.md). The recordings are found by the files' bytes; `python3 tools/sample-documents/check-recordings.py` says whether yours match. If they do not (another zlib may pack them differently), the few samples the tests use are committed as they were recorded, in `backend/src/test/resources/analysis/samples/`.

To use the real model instead of the recordings, you need the gcloud CLI and a Google Cloud project of your own with the Vertex AI API enabled, billing on and the Vertex AI User role for your account; the model and the embeddings are asked in the EU. From the repository root:

```bash
gcloud auth application-default login
gcloud auth application-default set-quota-project <your-project>
cd backend
SPRING_PROFILES_ACTIVE=local RECHNUM_ANALYSIS_MODEL_PROVIDER=gemini RECHNUM_ANALYSIS_MODEL_PROJECT=<your-project> ./mvnw spring-boot:run
```

Name your project: without it, the calls go to the project `rechnum` and are refused. Without a valid login the backend does not start, or, with one that has expired, every analysis fails. Each call costs money and is recorded in the run; the first account assignment also embeds the whole standard chart of accounts once. Whatever you upload is sent to Google in your project.

## Repository

| Path           | Contents                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------- |
| `backend/`     | Spring Boot 4.1, Java 25, Maven wrapper. Conventions: [backend/CLAUDE.md](backend/CLAUDE.md) |
| `frontend/`    | Angular 22, Tailwind CSS. Conventions: [frontend/CLAUDE.md](frontend/CLAUDE.md)              |
| `compose.yaml` | Local PostgreSQL 18 with pgvector, Redis 8, Mailpit and fake-gcs-server (Cloud Storage)      |
| `infra/`       | Database roles for local development and tests                                               |
| `docs/`        | Architecture and flow diagrams, decisions (`adr/`), product definition (`product/`)          |
| `tools/`       | Sample documents for the analysis, and `ask-model.sh` to record the model's answers to them  |
| `.github/`     | CI workflow and Dependabot                                                                   |

Repository-wide rules (language, comments, Git workflow): [CLAUDE.md](CLAUDE.md).

## Checks

The same checks run in CI on every pull request; `CI OK` must pass.

|                                                                           | Command                                                                                                        |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Backend build, tests (Testcontainers, needs Docker), formatting, coverage | `cd backend && ./mvnw verify`                                                                                  |
| Backend formatting fix                                                    | `cd backend && ./mvnw spotless:apply`                                                                          |
| Frontend tests, lint, formatting, build                                   | `cd frontend && npm test -- --watch=false --coverage && npm run lint && npm run format:check && npm run build` |
| Translations                                                              | `cd frontend && npm run i18n:extract && npm run i18n:check`                                                    |
| API spec after API changes                                                | `cd backend && ./mvnw test -Dtest=OpenApiSpecTest -Dopenapi.update=true`                                       |
| Analysis flow after changing a step                                       | `cd backend && ./mvnw test -Dtest=AnalysisDiagramTest -Danalysis.diagram.update=true`                          |

## Troubleshooting

<details>
<summary>Common problems when running locally</summary>

- **Backend does not start, "Unable to connect to Docker":** start Docker first; the local profile starts the Compose services itself.
- **Backend does not start, "password authentication failed for user rechnum_owner":** the local database was created before the database roles existed. Recreate it, which deletes the local data: `docker compose down -v`.
- **Backend does not start, Flyway "checksum mismatch":** a migration changed on a branch after your local database applied it. Recreate the database: `docker compose down -v`.
- **An analysis fails at once:** the recorded model only knows the sample documents as `generate.py` writes them; see Getting started.
- **`./mvnw` fails with an unsupported class version:** `JAVA_HOME` does not point to JDK 25.
- **Frontend build fails in `generate:api`:** the API client generator needs Java on the `PATH`.
- **Signed out after every reload:** the refresh cookie is `Secure`. Chrome and Firefox accept it on `http://localhost`, other browsers may not; use one of these two locally.

</details>

## License

[MIT](LICENSE)
