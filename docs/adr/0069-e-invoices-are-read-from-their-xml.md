# 0069. E-invoices are read from their XML

- Status: Accepted
- Date: 2026-12-14

## Context

Since 1 January 2025 an invoice between businesses in Germany is to be an e-invoice (§ 14 UStG): structured data after EN 16931, sent as XRechnung or as ZUGFeRD/Factur-X. Issuers may still send other invoices until the end of 2026, those with a turnover of at most 800,000 € until the end of 2027. In a hybrid invoice such as ZUGFeRD only the XML counts; the PDF beside it has no legal weight (BMF letter of 15 October 2025). An e-invoice whose XML breaks the standard is no e-invoice but an "other invoice".

rechnum takes PDFs only (ADR 0031) and reads them with the model (ADR 0039), which already foresaw that e-invoices are read from their data, without AI (#354).

EN 16931 gives each value a meaning of its own, a business term (BT-1 the invoice number, BT-2 its date, BT-112 the total with tax, …), and two syntaxes write them: UBL (`Invoice`, `CreditNote`) and UN/CEFACT CII (`CrossIndustryInvoice`). ZUGFeRD and Factur-X are CII inside a PDF; an XRechnung is either. Their profiles say which values a file must hold; MINIMUM and BASIC WL lack values an invoice needs and are no e-invoices.

The product owner agreed the screens as the prototype "E-Rechnungen", version "v3 Vereinbart" (https://claude.ai/artifact/UCbYm27J5f2oSXsBnbXx5Y), on 14 December 2026.

## Decision

**Taking XML in**

- **XML files are taken in besides PDFs**, on the same upload, up to 20 MB each. A file counts as XML when its first element is a UBL `Invoice` or `CreditNote` or a CII `CrossIndustryInvoice` in their namespaces; any other XML is refused at the upload with the reason that it is no invoice, as any other kind of file is. A file's name and declared type are not trusted.
- **The XML is the original.** It is stored byte for byte as it came (ADR 0016). For a ZUGFeRD the original is the PDF that carries the XML.
- **XML is read only by a hardened parser.** A file with a document type declaration is refused; no external entity, schema or include is fetched. The upload reads a file only as far as its first element. Reading it whole happens in the analysis worker, as for PDFs (ADR 0040).

**Reading an e-invoice**

- **Mustang** (`org.mustangproject`, Apache 2.0) reads both syntaxes into the business terms and validates them: the XML schema, the EN 16931 rules and, when the file declares itself an XRechnung, the XRechnung rules. Where its validator turns out not to check the XRechnung rules of a UBL file, the KoSIT validator (Apache 2.0) checks them; the first issue settles this with sample files. A ZUGFeRD's conformance to PDF/A is not checked, as only its XML counts.
- **rechnum works with business terms, never with tag names**: the same value lands in the same field and shows in the same place whichever syntax the file uses.
- **What a file is, is found from its content.** The step `inspect` tells an XML file, and finds a CII invoice attached to a PDF, whatever the attachment is called.
- **A new step `einvoice` (code) follows `inspect`** and ends in one of four ways:
  - *A valid e-invoice* (an XML file, or a ZUGFeRD from the profile EN 16931 up): its values take the shape the calls A, B and C give. These calls and `locate` do not run, and the run calls no model.
  - *No e-invoice*: a PDF without XML goes on as today.
  - *A faulty ZUGFeRD*: its XML breaks a rule, or its profile is MINIMUM or BASIC WL. The PDF is read with the model as any PDF, and the invoice carries the information "fehlerhafte E-Rechnung" with the rules broken: legally it is an other invoice. It never stops the invoice, also not after the transition ends (product owner, 14 December 2026).
  - *An invalid XML file*: the run ends without an invoice, as the gate's stops do; the document asks for action and shows each broken rule with its line. A person enters the invoice by hand or puts the document in the trash. There is nothing else to read it from, so no model is asked.
- **The XML holds.** Its values are not compared with the printed page, and the page of a ZUGFeRD is not read again. The steps after it run as for any invoice: `gate` (the kind from the invoice type code), `normalise`, `repeat`, `normaliseAmounts`, `normalisePositions` and `assess`, which still looks for the values the law requires (§ 14 Abs. 4 UStG). A value from the XML counts as certain evidence; the thresholds for the model's confidence (ADR 0041) do not apply to it. Then the accounts are assigned as for any invoice (ADR 0053).

**Showing it**

- Each document carries a **badge** from its run: PDF, ZUGFeRD, XML, "ZUGFeRD · fehlerhaft" or "XML · ungültig". A PDF shows PDF until its run found more. "XML" names the kind of file, as "PDF" does; the standard (such as XRechnung 3.0 · UBL) is named in the view.
- An XML file has no page. The browser draws a **readable view** from the business terms the API returns, and shows the source as plain text beside it. No style sheet or markup from the file is ever rendered.

## Consequences

- ADR 0031's "PDF only" ends. ADR 0039 gains the step `einvoice` and a path without calls; the analysis flow (`docs/flows/analysis.md`) changes with the code that declares it.
- An XML parser of untrusted files joins the PDF reader (ADR 0040): its updates are security fixes, and tests feed it files made to break it (a document type declaration, an external entity, deep nesting, a file at the size limit).
- Mustang brings its own dependencies, among them a Schematron engine; their size and the time a validation takes are measured with the first issue.
- An e-invoice costs no model call. Its values are as certain as the issuer wrote them: a difference between the XML and the printed page of a ZUGFeRD is not looked for, as the XML is what counts.
- E-invoices that arrive by email come with email intake (#270).
