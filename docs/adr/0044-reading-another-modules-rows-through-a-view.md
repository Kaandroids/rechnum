# 0044. Reading another module's rows through a view it publishes

- Status: Accepted
- Date: 2026-11-22

## Context

Modules use each other only through their public API (ADR 0001). For single records that is a Java method, such as `Documents.hold`. A list is different: the invoices are listed in the order their documents arrived, without those in the trash, a page at a time and searchable. Asking the document module for each invoice's document in Java would read every invoice to find one page, and a filter on another module's data can only be done well in the query itself.

## Decision

- **A module that lets others read its rows in their queries publishes a view** of exactly the columns it shares, in its own migration, and owns it like its tables. Other modules read the view, never the tables behind it.
- **The view is `security_invoker`**, so the reader's row-level security applies as on the table (ADR 0020), and grants `rechnum_app` only `select`. A test fails for a view the application can read that is not.
- The first is `document_standing` (id, tenant, file name, arrival, trash), read by the invoices.
- Writes still go through the owning module's Java API; a view is for reading only.

## Consequences

- A module can change its tables freely as long as its views keep their columns; a column dropped from a view is a breaking change for its readers, which their tests show.
- What one module shares with another is written down in one place, the view's migration, and can be reviewed there.
- Spring Modulith's test (ADR 0001) checks Java dependencies only; a query on another module's table instead of its view is caught by review, not by a test.
