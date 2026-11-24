# 0047. The same invoice again gets no invoice of its own

- Status: Accepted
- Date: 2026-11-24

## Context

An exact copy of a file is caught on upload by its hash (ADR 0031). The same invoice scanned again, sent once more by email or saved as another file has other bytes and passes that check. Its invoice would be checked, released and paid twice. The gate of #343 is to catch it; the product owner decided on 2026-11-24 that such a document gets no invoice.

## Decision

- **A step of its own, in code:** `repeat`, after `normalise` and before `locate` (ADR 0039). It compares with the organization's other invoices once the values are data, and a repeated invoice costs no further step.
- **The same invoice** has the same sender, number and invoice date. The sender is compared by the surest field both invoices have: the VAT id, else the tax number, else the name. Two VAT ids that differ are two senders, whatever their names say; invoices without a sender field in common are not the same. Sender and number are compared without regard to case and spaces, the date as a day. A value with a doubt that still has a value counts, as a VAT id with a wrong check digit names the same sender on both. Without a sender, a number or a day the invoice cannot be compared and is taken as new.
- **Looked at anew in every run:** the step reads the organization's invoices, which change between runs, so a run started again does not take over what an earlier run found.
- **What counts:** the organization's invoices as they stand, with a person's corrections (ADR 0045). Not the document's own invoice, and not invoices whose documents are in the trash. The earliest such invoice is the one named.
- **No invoice:** the run ends after the step. The document asks for action in the inbox (`REPEATS_INVOICE`, ADR 0043), and the analysis result names the invoice it repeats, or says that invoice is in the trash or deleted for good meanwhile. The audit entry `document.analysed` holds the result and the id of that invoice.
- **A person decides:** the document goes to the trash, or, once #348 lets a person overrule a stop, becomes an invoice of its own. A document stopped as a repeat is not let through by itself when the invoice it repeats goes to the trash later; it says so, and a person decides.

## Consequences

- Two files of the same invoice analysed at the very same moment both pass: neither invoice exists while the other run looks. The worker takes runs one by one per instance, and the same invoice twice in the same seconds is rare; a check of the invoice when it is released can catch what is left.
- Comparing by the name alone can take two invoices of different senders with the same name, number and day for one. The document then asks a person, who sees the invoice it is taken for.
