# Sample documents

Documents for trying rechnum by hand: invoices of a few suppliers to one business, and files that
test what uploading and the document window do with them. All names, addresses, VAT ids and bank
accounts are invented.

```sh
python3 tools/sample-documents/generate.py   # writes them to tools/sample-documents/out/, clearing it first
```

Python 3.9 or later, standard library only. Every run writes the same bytes, so a file uploaded
again is always found to be a copy.

The backend holds the model's recorded answers for these files, found by their bytes
(`backend/src/main/resources/analysis/recorded/`): locally the analysis of a sample document
answers without calling Google. A change to the generator that changes a file's bytes needs its
answer recorded again (`tools/ask-model.sh <pdf> --record`).

The business they are addressed to is **Muster GmbH**, Musterstraße 1, 10115 Berlin
(USt-IdNr. DE123456788). VAT ids and IBANs carry valid check digits.

The file picker offers only PDFs; drag `scan_ohne_endung` and `Foto_Quittung.jpg` onto the field
instead.

| File | What it is for |
|---|---|
| `RE-2026-11-4711_Kaiser_Buerobedarf.pdf` | an invoice with several lines (19 %) |
| `NetHost_Rechnung_2026-11.pdf` | a monthly hosting invoice, paid by SEPA direct debit |
| `Fachverlag_Weber_RE-88213.pdf` | books at 7 % and shipping at 19 % |
| `Elektro_Schulz_Rechnung_1142.pdf` | three pages |
| `Tankquittung_Suedkreuz_14-11.pdf` | a fuel receipt below 250 € (Kleinbetragsrechnung) |
| `Rechnung_Bürobedarf_März_Größe.pdf` | umlauts and ß in the file name, for the download |
| `RE-2026-11-4711_Kaiser_Buerobedarf (1).pdf` | the same bytes as the first: found to be a copy |
| `RE-2026-11-4711_Kaiser_Buerobedarf_neu_gescannt.pdf` | the same invoice in another file: not found, as a check of the bytes cannot |
| `Jahresordner_2025_gescannt.pdf` | 22 MB: refused before it is sent |
| `Sammelscan_knapp_unter_20MB.pdf` | at most 20 MiB, the limit, by less than one image row: taken |
| `Sammelscan_knapp_ueber_20MB.pdf` | one image row over 20 MiB: refused |
| `Foto_Quittung.jpg` | a photo, no PDF: refused |
| `Rechnung_angeblich.pdf` | text named `.pdf`: refused by its first bytes |
| `scan_ohne_endung` | a PDF without an extension: taken |
| `Eingangsrechnung_Generalunternehmer_…_Nr_7_von_12.pdf` | a long file name |
| `Newsletter_November.pdf` | no voucher: to put in the trash and delete for good |
| `Defekt_abgeschnitten.pdf` | a PDF cut short: taken, but cannot be shown |
| `Verschluesselt_Passwort.pdf` | encrypted (password `rechnum`): taken, but cannot be shown |
| `Lieferschein_quer.pdf` | a landscape page |
