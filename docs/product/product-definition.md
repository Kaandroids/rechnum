# Product definition

What rechnum is, who it is for and what it does. Architecture decisions live in [docs/adr](../adr/README.md); this document describes the product they serve. It is the reference for designs, milestones and user stories, and it changes as the product does.

## Vision

rechnum turns the documents a German business receives into bookkeeping that its tax advisor can trust. Invoices arrive by email or upload, rechnum reads, checks and pre-books them, matches them with the bank, and hands the advisor a clean month together with a report the advisor can pass on to the client.

AI does the work, people decide: every proposal shows how certain it is and what it rests on, and nothing is final until a person confirmed it.

## Who it is for

| Persona                                                            | Organization | Wants                                                                                               |
| ------------------------------------------------------------------ | ------------ | --------------------------------------------------------------------------------------------------- |
| **Owner** (Inhaber, Geschäftsführer) of a small or medium business | Company      | Spend minutes, not evenings, on paperwork; know where money goes; no surprises from the tax office. |
| **Bookkeeper** (Buchhaltung) in a company                          | Company      | Every invoice captured once, correctly; payments matched; a closed month without chasing documents. |
| **Tax advisor** (Steuerberater, Berufsträger)                      | Advisor firm | Complete, pre-checked documents from clients; less data entry; advice that clients see value in.    |
| **Firm employee** (Kanzleimitarbeiter)                             | Advisor firm | Work through many clients' months efficiently; see at a glance which client needs what.             |

Bookkeeping offices (`BOOKKEEPING_FIRM`, ADR 0021) work like advisor firms within what § 6 StBerG allows them.

The company is the customer of record and owns its data and archive (ADR 0016, 0021). Advisor firms are the main sales channel: one firm brings many clients.

## Principles

- **Human in the loop.** AI proposes, a person confirms. Low confidence is shown as a warning with its reason, never decided silently. rechnum flags duplicates and irrelevant documents; the user discards them.
- **Explainable.** Every value the AI read carries its confidence and shows where on the document it stands; a doubtful value says why (ADR 0039). Edited values are marked as edited by a person.
- **Nothing disappears.** Discarding is a soft delete: the item leaves the working views but stays in the archive and the audit log (ADR 0016, 0017).
- **The client owns its data.** Advisors work through mandates within the scope the client granted (ADR 0004, 0021); changing advisors never costs the client its archive.
- **Compliant by design.** GoBD archive and audit trail, GDPR, data in the EU.

## The core flow

```
Intake ─► Triage ─► Extraction ─► Checks ─► Booking proposal ─► Bank matching ─► Review ─► Release ─► Month close ─► DATEV
```

1. **Intake.** Users upload PDFs in the app. Each organization also gets its own rechnum email address; PDFs attached to emails sent or forwarded there are taken in. Upload is built first, email follows with its own decision (ADR 0031, #270). XML e-invoices and photos are not taken in yet; each needs its own decision. The original file is archived as received.
2. **Triage.** rechnum recognizes exact and content duplicates and documents that are not invoices (newsletters, terms of service, reminders without a new invoice) and flags them. The user discards or keeps them.
3. **Extraction.** E-invoices (XRechnung, ZUGFeRD, Factur-X) are read from their structured data without AI. Other PDFs are read by AI, processed in the EU (ADR 0038): header, parties, line items and VAT, each field with its confidence and its place on the document, checked by rules wherever a rule can decide (ADR 0039). rechnum also decides whether the invoice is incoming or outgoing and whether it is addressed to this organization at all.
4. **Checks.** Mandatory contents (§ 14 UStG, relaxed for small invoices, § 33 UStDV), arithmetic and VAT rates, VAT ID (BZSt/VIES), reverse charge (§ 13b UStG), plausibility (dates, amounts, known supplier with a changed IBAN).
5. **Booking proposal.** Double-entry booking per invoice on the organization's chart of accounts (SKR03 or SKR04): accounts per line, tax key (BU-Schlüssel), counter account with supplier and customer accounts (Kreditoren, Debitoren), booking text. Assets are recognized and get a depreciation plan (AfA: straight-line, GWG, pool, special depreciation). Entertainment and gifts get their special treatment.
6. **Bank matching.** Bank statements are imported as CSV files at first; a live bank connection follows later. Transactions are matched with invoices by reference, invoice number, amount, IBAN and name, including partial and collective payments and cash discounts (Skonto). Each invoice gets a payment status: open, partly paid, paid, overpaid or paid twice. The client, or its advisor if the mandate scope allows it, imports statements; only the client's owner or admin will connect accounts live, because under PSD2 only the account holder can consent and authenticate. Mismatches are flagged. Matches are proposed with their confidence and confirmed by a person, many at once where they are certain.
7. **Review.** The client verifies the analysis, the booking and the payment match, edits where needed and marks the invoice as checked. An invoice that is not paid yet can still be checked and released; its payment is matched when it arrives.
8. **Release.** The advisor, or a client member with the permission to release, releases checked invoices for export. Releasing is the approval: nothing goes to DATEV without it. Optionally, the organization requires four eyes, so that checking and releasing are done by different people, for all invoices or above an amount.
9. **Month close.** rechnum prepares a monthly report with key figures and anomalies, for example an unusual change on an account (such as 4880) compared with earlier months. Advisors and clients can also record anomalies by hand. The advisor reviews and approves the report, then releases it to the client.
10. **DATEV export.** Released bookings and their documents go to DATEV.

## Conversations

Every invoice, bank transaction and anomaly has threads attached to it:

- **Shared:** the client and its advisor firm both read and write it.
- **Internal:** only members of the writer's own organization see it; the advisor firm's internal notes stay with the firm, the client's with the client.

Messages are part of the archive (ADR 0016).

## Shared documents and signatures

Client and advisor firm share a structured folder per mandate for everything that is not an invoice: engagement letters, powers of attorney, annual accounts, tax assessments, questionnaires. Either side uploads; folders keep the documents in order (for example by year and topic). A document can be sent for signature, and the other side signs it online; the signed version and who signed when are archived. Which documents need which form of signature (text form, qualified electronic signature) is decided per document type (#123).

## Document statuses

`Received → Action needed → Checked → Released → Exported`, with `Discarded` reachable from any status before export. The client checks; the advisor or a client member with the permission releases. _Action needed_ collects everything a person must look at: a flagged duplicate, low confidence, a failed check, a document not addressed to this organization. Exported documents are final (GoBD); corrections are new entries.

An invoice read from a document has its own status: to check ("Zu prüfen"), action needed and checked (ADR 0039, ADR 0050); while it is read, its document says so in the inbox. While an invoice is checked, its document can no longer be discarded; the check can be withdrawn until the release.

## AI assistant

Users ask questions about their own books in plain language: "When did we buy the new laptop?", "What did we pay Telekom last year?", "Which invoices from Müller are still open?". Every document is stored with a short summary of what it is about, and summaries, extracted data and bookings are searchable by meaning, not only by words. The assistant answers from the organization's own data only and always links the documents it relied on.

- Figures come from the bookings and extracted data, computed by rechnum, never estimated by the AI.
- It sees exactly what the asking user may see: their organization's data, and for advisors their mandates within the scope.
- It answers and finds; it does not change data.

## Pricing

Per organization, by subscription. A client pays for itself, or an advisor firm pays for the clients it chooses to cover.

## Not in scope for now

- Writing and sending outgoing invoices (e-invoicing obligation to send from 2027/2028; a later milestone).
- Making payments.
- Payroll, tax returns and filing to ELSTER (UStVA, annual accounts): the advisor does these in DATEV.
- A native mobile app; the web app works on phones.

## Learned from AutoFin and Harper

rechnum is the professional successor of two earlier projects of the author. What carries over:

- The analysis pipeline: e-invoice data first, AI extraction with a confidence per field, doubtful values routed to review (in rechnum by evidence, not by the confidence alone, ADR 0039), HyDE plus embeddings to choose SKR accounts, rule-based tax keys, § 14 UStG checks.
- Recipient check: the invoice must be addressed to the organization (name and address), else it needs action.
- Learning from corrections: a user's correction (this supplier always books to that account) is preferred the next time.
- Bank matching rules with scores, collective payments and Skonto, starting from CSV statements.
- Comments on invoices and transactions, split into internal and shared.
- An assistant that answers questions over the organization's own documents (retrieval-augmented generation).
- Advisor ideas: a per-client traffic light (ready, missing documents, problems), asking the client for a missing invoice right from a bank transaction, a generated GoBD process documentation (Verfahrensdokumentation).

What rechnum does differently: tenant isolation in the database (ADR 0020), an inbound address instead of storing users' mailbox passwords, a live bank connection after starting with CSV files, double-entry bookings instead of single account suggestions, and an advisor workflow with mandates, reports and anomalies.

## Glossary

| Term               | Meaning                                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| Organization       | A tenant: a company, an advisor firm or a bookkeeping office (ADR 0004, 0021).                                             |
| Mandant            | A client of an advisor firm: a company organization.                                                                       |
| Mandate (Mandat)   | The relation between an advisor firm and a client, with scope and period (ADR 0021).                                       |
| Document (Beleg)   | Any file taken in; an invoice once it is recognized as one.                                                                |
| Booking (Buchung)  | A double-entry record with accounts, tax key, amount and document.                                                         |
| SKR03 / SKR04      | The standard charts of accounts (DATEV) an organization books on.                                                          |
| BU-Schlüssel       | DATEV tax key on a booking that determines the VAT treatment.                                                              |
| Anomaly            | Something in the books a person should look at, found by rechnum or recorded by hand.                                      |
| Month close        | The monthly review of a client's books, ending with the advisor's approved report.                                         |
| Release (Freigabe) | The approval of checked invoices for export, by the advisor or a permitted client member.                                  |
| Shared folder      | The documents a client and its advisor firm exchange outside of invoices, organized in folders, with online signatures.    |
| Summary            | A short description of a document's content, created at extraction and used by search and the assistant.                   |
| Thread             | A conversation attached to an invoice, transaction or anomaly; shared with the other side or internal to one organization. |

## Open questions

- Inbound email: provider, address scheme, how senders are verified, spam, and mails without a PDF attachment (ADR, #270).
- Intake beyond PDF: XML e-invoices (XRechnung) and photos of receipts (ADR 0031 leaves each to its own decision).
- Bank: the CSV formats to support first (bank exports, CAMT); later the provider of a live connection (PSD2/FinTS aggregator) and its cost (ADR).
- Where an advisor firm's internal notes on a client's invoice are stored: in the firm, not in the client's archive (ADR).
- DATEV: CSV/EXTF import first or DATEV partner interfaces (Belegtransfer, Buchungsdatenservice) right away.
- AI assistant: search design (semantic search over summaries combined with queries on bookings), and which questions it answers in the first version.
- Signatures: text form inside rechnum or a qualified electronic signature through a trust service provider, and which provider (#123).
- Which steps the mandate scope can grant to advisors besides releasing, for example checking on the client's behalf.
