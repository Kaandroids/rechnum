# 0069. E-invoices are read from their XML

- Status: Accepted (settled with sample files in #571: Mustang's validator checks the XRechnung rules in UBL too, so the KoSIT validator is not needed; its report says where a rule broke as an XPath, not a line, so rechnum finds the line itself; it finds an invoice attached to a PDF only by the file names it knows, so `inspect` finds attachments itself and gives Mustang the XML; its reading of UBL leaves out the buyer's name (BT-44) and takes the seller's trading name (BT-28) for its name (BT-27), so each business term is tested in both syntaxes and what Mustang misses is read by rechnum; what reading and validating need is 15 jars and 20 MB instead of 77 and 51; a validation takes about a second the first time and 25 to 180 ms after)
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
- **An XML original is downloaded, never shown.** It is sent as `application/xml` with `Content-Disposition: attachment` and `nosniff`, as a PDF is sent as `application/pdf` (ADR 0031), so a browser never runs a script or a style sheet a crafted file carries.
- **Every XML passes rechnum's own hardened parser first**, whether a file of its own or attached to a PDF: a document type declaration is refused, no external entity, schema or include is fetched, and nesting and size are bounded. Only XML that passes goes to the library below, whose own parser factories are set the same way and tested with the same crafted files. The upload reads a file only as far as its first element; reading it whole happens in the analysis worker, as for PDFs (ADR 0040).

**Reading an e-invoice**

- **Mustang** (`org.mustangproject`, Apache 2.0) reads both syntaxes into the business terms and validates them: the XML schema, the EN 16931 rules and, when the file declares itself an XRechnung, the XRechnung rules. Where its validator turns out not to check the XRechnung rules of a UBL file, the KoSIT validator (Apache 2.0) checks them; the first issue settles this with sample files. A ZUGFeRD's conformance to PDF/A is not checked, as only its XML counts.
- **rechnum works with business terms, never with tag names**: the same value lands in the same field and shows in the same place whichever syntax the file uses.
- **What a file is, is found from its content.** The step `inspect` tells an XML file, and finds an invoice attached to a PDF, whatever the attachment is called: CII as ZUGFeRD and Factur-X write it, UBL as an XRechnung may be attached, and the older ZUGFeRD 1.0.
- **Only errors count.** A rule broken at the level error (a fatal assertion of the Schematron, a rejection by the validator) makes a file faulty or invalid. A warning does not; it is shown as information on the invoice.
- **A new step `einvoice` (code) follows `inspect`** and ends in one of four ways:
  - *A valid e-invoice*: an XML file or an attached XML from the profile EN 16931 up, without errors. Its values take the shape the calls A, B and C give. These calls and `locate` do not run, and the run calls no model.
  - *No e-invoice*: a PDF without an attached invoice goes on as today.
  - *A faulty ZUGFeRD*: the XML attached to a PDF has an error, its profile is MINIMUM or BASIC WL, or it is ZUGFeRD 1.0, which predates EN 16931. The PDF is read with the model as any PDF, and the invoice carries the information "fehlerhafte E-Rechnung" with the rules broken: legally it is an other invoice. It never stops the invoice, also not after the transition ends (product owner, 14 December 2026).
  - *An invalid XML file*: an XML file of its own that has an error, or whose profile is below EN 16931. The run ends without an invoice; the document asks for action with a reason of its own beside `NOT_AN_INVOICE` and `SEVERAL_DOCUMENTS` (ADR 0043) and shows each broken rule with its line. A person enters the invoice by hand (ADR 0049) or puts the document in the trash. The gate's "take it as an invoice" (ADR 0039) is not offered, as no values were read to go on with, and no model is asked, as there is nothing else to read the file from.
- **The XML holds.** Its values are not compared with the printed page, and the page of a ZUGFeRD is not read again. The steps after it run as for any invoice: `gate` (the kind from the invoice type code), `normalise`, `repeat`, `normaliseAmounts`, `normalisePositions` and `assess`. Where these steps need the calls' outputs, they take `einvoice`'s, which come in the same shape and say where they came from.
- **A value from the XML is its own evidence.** It has no page and no position, and needs none: `assess` takes the source XML as certain, the thresholds for the model's confidence (ADR 0041) do not apply, and no "not found on the document" or `PAGE_WITHOUT_TEXT` arises. The values the law requires are still looked for (§ 14 Abs. 4 UStG, ADR 0062): in an e-invoice a value counts as there when the XML holds it, where on a PDF it counts as there when it is printed. Then the accounts are assigned as for any invoice (ADR 0053).

**Showing it**

- Each document carries a **badge** from its run: PDF, ZUGFeRD, XML, "ZUGFeRD · fehlerhaft" or "XML · ungültig". A PDF shows PDF until its run found more. "XML" names the kind of file, as "PDF" does; the standard (such as XRechnung 3.0 · UBL) is named in the view.
- An XML file has no page. The browser draws a **readable view** from the business terms the API returns, and shows the source as plain text beside it. No style sheet or markup from the file is ever rendered.

## Consequences

- ADR 0031's "PDF only" ends, and its downloads gain the XML type. ADR 0039 gains the step `einvoice` and a path without calls; ADR 0043 a reason for a stop; ADR 0049 a case for entering an invoice by hand; ADR 0062 when a required value counts as there in an e-invoice. The analysis flow (`docs/flows/analysis.md`) changes with the code that declares it, the documents flow and the architecture with the upload.
- An XML parser of untrusted files joins the PDF reader (ADR 0040): its updates are security fixes, and tests feed it files made to break it (a document type declaration, an external entity, deep nesting, a file at the size limit).
- Mustang does three things here: it finds the invoice attached to a PDF, reads either syntax into its model of the business terms (with profile and version), and validates the XML alone, never the PDF. rechnum keeps the rest: the upload's check, the hardened parse, the outcome, the mapping to the steps' outputs and the screens.
- Mustang brings 77 jars and 51 MB with it, most of them to write invoices (FOP, Batik and the JavaScript engine Rhino) or to check PDF/A (veraPDF). The first issue leaves out what reading and validating do not need, as far as their tests still pass, and measures the time a validation takes. A Mustang release counts as a security fix, as the PDF reader does.
- Product owner's choice of 14 December 2026: Mustang over a reader of rechnum's own with Saxon and the official rule files alone, which would have needed one jar instead of 77 but a mapping of both syntaxes to maintain.
- An e-invoice costs no model call. Its values are as certain as the issuer wrote them: a difference between the XML and the printed page of a ZUGFeRD is not looked for, as the XML is what counts.
- E-invoices that arrive by email come with email intake (#270).
