# 0067. A changed setting assigns accounts again on request

- Status: Accepted
- Date: 2026-12-01

## Context

The account assignment reads the organization's chart in use, its lines of business and whether it is a small business (ADR 0053, 0055, 0066). None of them was part of the inputs hash that decides whether an invoice is assigned again, so a changed setting never reached invoices assigned before, not even when a person started the assignment again (#538). Assigning every unchecked invoice again when a setting changes would cost model calls nobody asked for, change accounts nobody looks at, and settings change rarely.

## Decision

- **The settings join the inputs hash:** the chart in use (the standard, or the copy by its id), the lines of business as a set with the main one, and being a small business. A changed setting starts nothing by itself; it counts once the invoice changes for another reason.
- **A person asks for the accounts again:** an invoice not checked, whose reading has no stopping doubt, offers "Konten neu zuordnen" in its menu (`POST …/documents/{id}/analysis/assign-accounts`, `EDIT_DOCUMENTS`). It queues a run whatever changed, counted as a run started again, audited as `invoice.accounts_assigned_again`. The accounts a person chose stay, as after any run. Asked again while a run for the same inputs is under way, it keeps that run.
- **The settings say so** where they change: being a small business, the lines of business, and the chart put in use.

## Consequences

- An invoice assigned before keeps its accounts until it changes or a person asks; the note in the settings says both.
- Runs recorded before this decision hash their inputs without the settings: the next change of such an invoice assigns it once again. rechnum is not deployed yet, so this touches local data only.
- Accounts added to or changed in the copy in use are not in the hash: a person asks for the accounts again where they matter.
