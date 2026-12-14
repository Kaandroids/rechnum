# Architecture Decision Records

Short records of significant architecture decisions: what we decided, why, and what follows from it.

- One decision per file, numbered: `NNNN-short-title.md`.
- Accepted ADRs are not rewritten. To change a decision, add a new ADR that supersedes the old one and update the old one's status.
- Statuses: `Proposed`, `Accepted`, `Superseded by NNNN`.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-modular-monolith.md) | Modular monolith | Accepted |
| [0002](0002-code-first-openapi.md) | Code-first OpenAPI with generated frontend client | Accepted, permissions outside the API check by 0026 |
| [0003](0003-multi-tenancy.md) | Multi-tenancy: shared schema with tenant_id and RLS | Accepted, tenant context specified by 0019, database roles and RLS by 0020 |
| [0004](0004-organizations-and-mandates.md) | Organizations, memberships and advisor mandates | Accepted, retention specified by 0017, audit log evidence extended by 0018, advisor firms and mandate setup specified by 0021 |
| [0005](0005-configuration-profiles.md) | Configuration profiles and environments | Accepted |
| [0006](0006-authentication.md) | Authentication: own JWT with in-memory access token and refresh cookie | Accepted, registration superseded by 0008, refresh CSRF protection extended by 0009, sessions and logout specified by 0010, token blacklist superseded by 0012 |
| [0007](0007-customer-roles-and-platform-staff.md) | Customer roles and platform staff access | Accepted |
| [0008](0008-email-first-registration.md) | Email-first registration | Accepted, sign-in on completion and the forwarded-link risk added by 0023 |
| [0009](0009-origin-check-on-refresh-cookie.md) | Origin check on endpoints that use the refresh cookie | Accepted |
| [0010](0010-sessions-and-logout.md) | Sessions, session lifetime and logout | Accepted, reuse detection refined by 0011, token blacklist superseded by 0012, session on completed registration added by 0023 |
| [0011](0011-refresh-token-reuse-interval.md) | Reuse interval for refresh tokens | Accepted |
| [0012](0012-session-revocation-list.md) | Revoke access tokens by session | Accepted |
| [0013](0013-rate-limiting.md) | Rate limiting of public auth endpoints | Accepted, keys refined by 0015, limits of the audit log check in 0027 |
| [0014](0014-frontend-stack.md) | Frontend stack: own components on Tailwind, Angular i18n, generated API client | Accepted |
| [0015](0015-rate-limit-keys-and-hashing-cap.md) | Rate limit keys and a cap on concurrent password hashing | Accepted |
| [0016](0016-gobd-archive.md) | rechnum is the archive of its customers' records | Accepted, storing document originals specified by 0030 |
| [0017](0017-retention-and-deletion.md) | Retention periods and yearly deletion | Accepted, showing a deleted actor in the audit log specified by 0024, periods of documents counted from their upload by 0034 |
| [0018](0018-evidence-for-records-and-exports.md) | Evidence for records and exports | Accepted, audit log export unsigned until signing exists by 0028 |
| [0019](0019-tenant-context-in-the-access-token.md) | Tenant context in the access token | Accepted |
| [0020](0020-database-roles-and-row-level-security.md) | Database roles and row-level security | Accepted |
| [0021](0021-advisor-firms-and-mandate-setup.md) | Advisor firms and mandate setup | Accepted, scope permissions specified by 0022, the type chosen first in the setup by 0064 |
| [0022](0022-permissions-by-organization-role.md) | Permissions by organization role | Accepted, reading the audit log added by 0024, open set in the API by 0026, documents by 0031 |
| [0023](0023-sign-in-after-completing-registration.md) | Sign in after completing the registration | Accepted |
| [0024](0024-reading-the-audit-log.md) | Reading the audit log | Accepted, what a check shows and how often it runs specified by 0027, export by 0028, what an entry is about and several areas by 0059 |
| [0025](0025-permissions-as-an-open-set.md) | Permissions as an open set in the API | Superseded by 0026 |
| [0026](0026-permissions-from-their-own-schema.md) | Permissions typed from their own schema | Accepted |
| [0027](0027-what-checking-the-audit-log-shows.md) | What checking the audit log shows | Accepted |
| [0028](0028-exporting-the-audit-log.md) | Exporting the audit log | Accepted, no note on the page about opening the file by 0060 |
| [0029](0029-screen-state-gallery.md) | A gallery of screen states | Superseded by 0032, then 0033 |
| [0030](0030-storing-document-originals.md) | Storing document originals | Accepted, retention only at release by 0034, files deleted on a task by 0035 |
| [0031](0031-taking-documents-in-by-upload.md) | Taking documents in by upload | Accepted, screens agreed as prototypes by 0033, files read on the server by 0040, XML e-invoices taken in and downloaded by 0069 |
| [0032](0032-agreeing-screens-in-a-mock-mode.md) | Agreeing screens in a mock mode of the app | Superseded by 0033 |
| [0033](0033-agreeing-screens-as-prototypes.md) | Agreeing screens as clickable prototypes | Accepted |
| [0034](0034-locking-documents-only-at-release.md) | Locking document originals only at release | Accepted |
| [0035](0035-deleting-files-only-on-a-task.md) | Deleting document files only on a task | Accepted |
| [0036](0036-search-terms-in-request-bodies.md) | Search terms in request bodies, never in URLs | Accepted |
| [0037](0037-coverage-thresholds.md) | Coverage thresholds of 90 % | Accepted |
| [0038](0038-ai-provider-and-data-location.md) | AI provider and where documents are processed | Accepted |
| [0039](0039-the-analysis-pipeline.md) | The analysis pipeline | Accepted, thresholds and which values count refined by 0041; call B and when the invoice is recorded by 0050; e-invoices read from their XML by 0069 |
| [0040](0040-reading-document-files-on-the-server.md) | Reading document files on the server | Accepted, XML files read by 0069 |
| [0041](0041-judging-values-by-two-thresholds.md) | Judging an invoice's values by two thresholds of its organization | Accepted, which doubts make an invoice need action superseded by 0062 |
| [0042](0042-recording-invoices-at-a-runs-end.md) | Invoices as a module of their own, recorded at a run's end | Accepted |
| [0043](0043-documents-the-analysis-stopped.md) | Documents the analysis stopped ask for action | Accepted, invalid XML e-invoices as a reason by 0069 |
| [0044](0044-reading-another-modules-rows-through-a-view.md) | Reading another module's rows through a view it publishes | Accepted |
| [0045](0045-correcting-what-the-analysis-read.md) | Correcting what the analysis read | Accepted |
| [0046](0046-checking-an-invoice.md) | Checking an invoice locks it and its document | Accepted, the accounts as a condition added by 0053 |
| [0047](0047-the-same-invoice-again.md) | The same invoice again gets no invoice of its own | Accepted |
| [0048](0048-taking-a-stopped-document-as-an-invoice.md) | A person can take a stopped document as an invoice | Accepted |
| [0049](0049-entering-an-invoice-by-hand.md) | An invoice the analysis cannot read is entered by hand | Accepted, also for invalid XML e-invoices by 0069 |
| [0050](0050-call-b-reads-the-amounts.md) | Call B reads the amounts, the payment and the tax notes | Accepted, line items moved to the first pipeline by 0052; the second pipeline's status and booking keys refined by 0053 |
| [0051](0051-settings-changes-in-a-change-log.md) | What a change of the settings said goes in a change log, not in the audit log | Accepted |
| [0052](0052-call-c-reads-the-positions.md) | Call C reads the positions | Accepted |
| [0053](0053-assigning-accounts.md) | Assigning accounts to an invoice's positions | Accepted, runs for every organization since 0058, step 5 amended by 0068 |
| [0054](0054-embeddings-and-vector-search.md) | Embeddings and vector search | Accepted |
| [0055](0055-charts-of-accounts.md) | Charts of accounts: rechnum's standard and each organization's copy | Accepted, the standard rebuilt on DATEV's chart and its categories replaced by 0057; a chart always in use since 0058 |
| [0056](0056-the-second-pipelines-runs.md) | The second pipeline's runs | Accepted, waits only for stopping doubts since 0062 |
| [0057](0057-skr03-from-datevs-chart.md) | rechnum's SKR 03 from DATEV's chart, in nine categories | Accepted |
| [0058](0058-every-organization-books-with-a-chart.md) | Every organization books with a chart of accounts | Accepted |
| [0059](0059-naming-what-an-audit-entry-is-about.md) | The audit log names what an entry is about by resolving it live | Accepted |
| [0060](0060-no-export-warning-on-the-audit-log-page.md) | No export warning on the audit log page | Accepted |
| [0061](0061-continuing-despite-doubts-no-correction-clears.md) | Continuing despite doubts no correction clears | Accepted, only stopping doubts since 0062 |
| [0062](0062-only-certain-findings-stop-an-invoice.md) | Only certain findings stop an invoice | Accepted, unknown codes, the shorter list and an invoice without tax amended by 0063, two account doubts removed by 0068, required values of e-invoices by 0069 |
| [0063](0063-stopping-findings-refined.md) | Stopping findings refined: unknown codes, the shorter list and an invoice without tax | Accepted |
| [0064](0064-what-an-organization-gives-when-it-is-set-up.md) | What an organization gives when it is set up | Accepted, what the settings keep amended by 0065 |
| [0065](0065-the-head-office-and-a-line-of-business-stay.md) | The head office and a line of business stay | Accepted |
| [0066](0066-an-invoice-to-a-small-business-claims-no-input-tax.md) | An invoice to a small business claims no input tax | Accepted, assigning again after a changed setting amended by 0067 |
| [0067](0067-a-changed-setting-assigns-accounts-again-on-request.md) | A changed setting assigns accounts again on request | Accepted |
| [0068](0068-the-model-chooses-among-the-candidates-only.md) | The model chooses each position's account among its candidates only | Accepted |
| [0069](0069-e-invoices-are-read-from-their-xml.md) | E-invoices are read from their XML | Accepted, what Mustang does and misses settled in #571 |
