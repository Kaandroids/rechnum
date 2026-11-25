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
answer recorded again (`tools/ask-model.sh <pdf> --record`, and with `--call-b` for every sample but a file of several documents: call B reads an invoice, and a document a person takes as one).

The business they are addressed to is **Muster GmbH**, Musterstraße 1, 10115 Berlin
(USt-IdNr. DE123456788). VAT ids and IBANs carry valid check digits, except one IBAN printed wrong on purpose (`Kaiser_RE-2026-11-4862_IBAN_Tippfehler.pdf`); a few suppliers have no VAT id.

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

For the amounts, the payment and the tax notes (call B, #351) and the legal checks of an invoice:

| File | What it is for |
|---|---|
| `Kaiser_RE-2026-11-4820_Skonto.pdf` | payment terms with a cash discount (2 % within 10 days, net 30) |
| `Holzbau_Abschlagsrechnung_Nr_2.pdf` | an advance invoice (Abschlagsrechnung) |
| `Holzbau_Schlussrechnung.pdf` | a final invoice that takes off two advances with their tax (§ 14 Abs. 5 UStG) |
| `Vogt_Grafikdesign_Kleinunternehmerin.pdf` | a small business: no VAT, the § 19 note, a tax number instead of a VAT id |
| `Vogt_Grafikdesign_mit_USt_ausgewiesen.pdf` | a small business that shows VAT all the same: not deductible (§ 14c Abs. 2) |
| `Datastroom_Invoice_2026-1107_Reverse_Charge.pdf` | an EU service in English: no VAT, the reverse charge note, both VAT ids |
| `Datastroom_Invoice_2026-1188_ohne_Hinweis.pdf` | the same supplier, 0 % without any note |
| `Alpen_Bueromoebel_innergemeinschaftliche_Lieferung.pdf` | goods from Austria: a tax-free intra-community supply (§ 14a Abs. 3) |
| `Brightlane_Invoice_USD.pdf` | a service from the USA in US dollars, paid by card |
| `Lindenhof_Bewirtung_2026-11-20.pdf` | a restaurant bill over 250 €: food at 7 % since 2026, drinks at 19 %, paid by card |
| `Hansen_Gebrauchtmoebel_Differenzbesteuerung.pdf` | used goods under the margin scheme (§ 25a): no VAT shown |
| `Kaiser_RE-2026-11-4833_Rechenfehler.pdf` | a total that is not net plus VAT |
| `Kaiser_RE-2026-11-4840_Rundung_je_Position.pdf` | VAT rounded per line: one cent more than the rate's sum rounded once |
| `Kaiser_RE-2026-11-4851_USt_zu_hoch.pdf` | VAT shown higher than 19 % of the net amount (§ 14c Abs. 1) |
| `Kaiser_RE-2026-11-4862_IBAN_Tippfehler.pdf` | an IBAN in the payment text whose check digits do not match |
| `Schulz_Rechnung_1187_16_Prozent_2026.pdf` | 16 %, a rate that only applied in the second half of 2020 |
| `Schulz_Rechnung_2020-0412_16_Prozent.pdf` | 16 % for a supply in November 2020, which was right then |
| `Kaiser_Rechnungskorrektur_zu_RE-2026-11-4711.pdf` | a correction with a negative amount, naming the invoice it corrects |
| `Nordhandel_Gutschrift_Provision_Oktober.pdf` | a self-billed credit note (Gutschrift im Sinne § 14 Abs. 2 UStG) to Muster GmbH |
| `Krueger_Hausmeister_unvollstaendig.pdf` | no invoice number, no time of supply, no tax number or VAT id |
| `Regio_Bahn_Fahrkarte_Berlin_Hamburg.pdf` | a train ticket (Fahrausweis, § 34 UStDV): gross with 7 % |
