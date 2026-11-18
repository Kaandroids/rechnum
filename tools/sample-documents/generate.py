#!/usr/bin/env python3
"""Generates sample documents for trying rechnum by hand: invoices of a few suppliers to one
business, and files that test what uploading and the document window do with them.

Python 3.9+, standard library only. The output is the same bytes on every run, so a file uploaded
again is always found to be a copy. Usage: python3 tools/sample-documents/generate.py [new-or-empty-out-dir]
"""

import hashlib
import random
import shutil
import sys
import zlib
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

# All of it is invented: names, addresses, VAT ids and bank accounts are examples, not real ones.
# The VAT ids and IBANs carry valid check digits, so a check of their form takes them.
CUSTOMER = ["Muster GmbH", "z. Hd. Buchhaltung", "Musterstraße 1", "10115 Berlin"]
CUSTOMER_VAT_ID = "DE123456788"

# A4 in points.
A4 = (595, 842)
A4_LANDSCAPE = (842, 595)


@dataclass
class Supplier:
    name: str
    street: str
    city: str
    vat_id: str
    iban: str
    bic: str
    bank: str
    register: str
    managing: str
    phone: str
    email: str


KAISER = Supplier(
    "Kaiser Bürobedarf GmbH", "Spitalerstraße 12", "20095 Hamburg", "DE811111113",
    "DE89 3704 0044 0532 0130 00", "COBADEFFXXX", "Commerzbank Hamburg",
    "Amtsgericht Hamburg HRB 123456", "Martina Kaiser", "040 1234567", "rechnung@kaiser-buerobedarf.example",
)
NETHOST = Supplier(
    "NetHost Rechenzentrum AG", "Hanauer Landstraße 300", "60314 Frankfurt am Main", "DE822222228",
    "DE02 1203 0000 0000 2020 51", "BYLADEM1001", "DKB Berlin",
    "Amtsgericht Frankfurt am Main HRB 98765", "Vorstand: Dr. Jonas Brandt", "069 9876543",
    "billing@nethost.example",
)
WEBER = Supplier(
    "Fachverlag Weber KG", "Leopoldstraße 44", "80802 München", "DE833333336",
    "DE66 7015 0000 0001 2345 67", "SSKMDEMMXXX", "Stadtsparkasse München",
    "Amtsgericht München HRA 54321", "Klaus Weber", "089 5550123", "vertrieb@fachverlag-weber.example",
)
SCHULZ = Supplier(
    "Elektro Schulz e.K.", "Sonnenallee 210", "12059 Berlin", "DE844444446",
    "DE82 1005 0000 0190 0000 44", "BELADEBEXXX", "Berliner Sparkasse",
    "Amtsgericht Charlottenburg HRA 44556 B", "Inhaber: Peter Schulz", "030 6123456",
    "buero@elektro-schulz.example",
)


@dataclass
class Item:
    text: str
    quantity: Decimal
    unit: str
    price: Decimal
    rate: int  # VAT in percent

    @property
    def net(self) -> Decimal:
        return (self.quantity * self.price).quantize(Decimal("0.01"), ROUND_HALF_UP)


@dataclass
class Invoice:
    supplier: Supplier
    number: str
    date: str
    period: str
    customer_number: str
    items: list
    due: str
    note: str = ""
    direct_debit: bool = False
    title: str = "Rechnung"
    extra_lines: list = field(default_factory=list)


def money(value: Decimal) -> str:
    """German format: 1.234,56 €."""
    text = f"{value:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"{text} €"


def amount(value: Decimal) -> str:
    text = f"{value.normalize():f}" if value == value.to_integral() else f"{value:.2f}"
    return text.replace(".", ",")


# --- A small PDF writer: text in the standard Helvetica fonts, lines, images, optional RC4. ---

# Widths of Helvetica's characters in thousandths of the font size, for right-aligned numbers.
_HELVETICA = {**{d: 556 for d in "0123456789"}, ".": 278, ",": 278, " ": 278, "€": 556, "-": 333, "%": 889}


def text_width(text: str, size: float, bold: bool = False) -> float:
    return sum(_HELVETICA.get(c, 611 if bold else 556) for c in text) * size / 1000


def pdf_string(text: str) -> bytes:
    raw = text.encode("cp1252")
    return b"(" + raw.replace(b"\\", b"\\\\").replace(b"(", b"\\(").replace(b")", b"\\)") + b")"


class Page:
    def __init__(self, size=A4):
        self.size = size
        self.ops = []
        self.images = {}

    def text(self, x, y, value, size=10, bold=False, gray=0.0):
        font = b"/F2" if bold else b"/F1"
        self.ops.append(
            b"%.3f g BT %s %.1f Tf %.2f %.2f Td %s Tj ET 0 g"
            % (gray, font, size, x, y, pdf_string(value))
        )

    def right(self, x, y, value, size=10, bold=False):
        self.text(x - text_width(value, size, bold), y, value, size, bold)

    def line(self, x1, y1, x2, y2, width=0.5, gray=0.6):
        self.ops.append(b"%.3f G %.2f w %.2f %.2f m %.2f %.2f l S 0 G" % (gray, width, x1, y1, x2, y2))

    def box(self, x, y, w, h, gray=0.95):
        self.ops.append(b"%.3f g %.2f %.2f %.2f %.2f re f 0 g" % (gray, x, y, w, h))

    def image(self, name, x, y, w, h, pixels_w, pixels_h, data, compress=True):
        self.images[name] = (pixels_w, pixels_h, data, compress)
        self.ops.append(b"q %.2f 0 0 %.2f %.2f %.2f cm /%s Do Q" % (w, h, x, y, name.encode()))


class Pdf:
    """Writes objects in order; with a password, strings and streams are RC4-encrypted (PDF 1.4)."""

    def __init__(self, file_id: bytes, password=None):
        self.objects = []
        self.file_id = hashlib.md5(file_id).digest()
        self.password = password

    def add(self, body: bytes, stream=None) -> int:
        self.objects.append((body, stream))
        return len(self.objects)

    def build(self, pages, info) -> bytes:
        fonts = self.add(
            b"<< /F1 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"
            b" /F2 << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >> >>"
        )
        pages_number = len(self.objects) + 1 + 2 * len(pages) + sum(len(p.images) for p in pages)
        kids = []
        for page in pages:
            xobjects = b""
            for name, (w, h, data, compress) in page.images.items():
                image = self.add(
                    b"<< /Type /XObject /Subtype /Image /Width %d /Height %d /ColorSpace /DeviceRGB"
                    b" /BitsPerComponent 8%s >>" % (w, h, b" /Filter /FlateDecode" if compress else b""),
                    zlib.compress(data, 1) if compress else data,
                )
                xobjects += b"/%s %d 0 R " % (name.encode(), image)
            content = self.add(b"<< /Filter /FlateDecode >>", zlib.compress(b"\n".join(page.ops)))
            resources = b"<< /Font %d 0 R /XObject << %s>> >>" % (fonts, xobjects)
            kids.append(
                self.add(
                    b"<< /Type /Page /Parent %d 0 R /MediaBox [0 0 %d %d] /Resources %s /Contents %d 0 R >>"
                    % (pages_number, page.size[0], page.size[1], resources, content)
                )
            )
        assert len(self.objects) + 1 == pages_number
        self.add(
            b"<< /Type /Pages /Kids [%s] /Count %d >>"
            % (b" ".join(b"%d 0 R" % kid for kid in kids), len(kids))
        )
        root = self.add(b"<< /Type /Catalog /Pages %d 0 R >>" % pages_number)
        info_number = self.add(
            b"<< " + b" ".join(b"/%s %s" % (k.encode(), pdf_string(v)) for k, v in info.items()) + b" >>"
        )
        encrypt = self._encryption() if self.password else None
        out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
        offsets = []
        for number, (body, stream) in enumerate(self.objects, 1):
            offsets.append(len(out))
            if encrypt and number == info_number:
                body = self._encrypt_strings(body, number)
            out += b"%d 0 obj\n" % number
            if stream is None:
                out += body
            else:
                data = self._rc4(self._object_key(number), stream) if encrypt else stream
                out += body[:-2] + b" /Length %d >>\nstream\n" % len(data) + data + b"\nendstream"
            out += b"\nendobj\n"
        encrypt_ref = b""
        if encrypt:
            offsets.append(len(out))
            out += b"%d 0 obj\n%s\nendobj\n" % (len(self.objects) + 1, encrypt)
            encrypt_ref = b" /Encrypt %d 0 R" % (len(self.objects) + 1)
        xref = len(out)
        out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(offsets) + 1)
        out += b"".join(b"%010d 00000 n \n" % offset for offset in offsets)
        file_id = self.file_id.hex().encode()
        out += (
            b"trailer\n<< /Size %d /Root %d 0 R /Info %d 0 R /ID [<%s> <%s>]%s >>\nstartxref\n%d\n%%%%EOF\n"
            % (len(offsets) + 1, root, info_number, file_id, file_id, encrypt_ref, xref)
        )
        return bytes(out)

    # Standard security handler, revision 2 (40-bit RC4), which every PDF reader knows.
    _PAD = bytes.fromhex("28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A")

    def _encryption(self) -> bytes:
        padded = (self.password.encode() + self._PAD)[:32]
        self._o = self._rc4(hashlib.md5(padded).digest()[:5], padded)
        permissions = -4
        self._key = hashlib.md5(
            padded + self._o + permissions.to_bytes(4, "little", signed=True) + self.file_id
        ).digest()[:5]
        u = self._rc4(self._key, self._PAD)
        return b"<< /Filter /Standard /V 1 /R 2 /O <%s> /U <%s> /P %d >>" % (
            self._o.hex().encode(), u.hex().encode(), permissions,
        )

    def _object_key(self, number: int) -> bytes:
        return hashlib.md5(self._key + number.to_bytes(3, "little") + b"\x00\x00").digest()[:10]

    def _encrypt_strings(self, body: bytes, number: int) -> bytes:
        # The info dictionary holds only literal strings without nested parentheses.
        parts = body.split(b"(")
        result = parts[0]
        for part in parts[1:]:
            text, rest = part.split(b")", 1)
            plain = text.replace(b"\\(", b"(").replace(b"\\)", b")").replace(b"\\\\", b"\\")
            result += b"<" + self._rc4(self._object_key(number), plain).hex().encode() + b">" + rest
        return result

    @staticmethod
    def _rc4(key: bytes, data: bytes) -> bytes:
        s = list(range(256))
        j = 0
        for i in range(256):
            j = (j + s[i] + key[i % len(key)]) % 256
            s[i], s[j] = s[j], s[i]
        out = bytearray()
        i = j = 0
        for byte in data:
            i = (i + 1) % 256
            j = (j + s[i]) % 256
            s[i], s[j] = s[j], s[i]
            out.append(byte ^ s[(s[i] + s[j]) % 256])
        return bytes(out)


def write_pdf(path: Path, pages, title: str, password=None, salt: str = ""):
    pdf = Pdf((path.name + salt).encode(), password)
    data = pdf.build(pages, {"Title": title, "Producer": "rechnum sample documents"})
    path.write_bytes(data)
    return data


# --- Documents ---


def letterhead(page: Page, supplier: Supplier, top: float):
    page.text(56, top, supplier.name, 16, bold=True)
    page.text(56, top - 16, f"{supplier.street} · {supplier.city}", 9, gray=0.35)
    page.text(56, top - 28, f"Tel. {supplier.phone} · {supplier.email}", 9, gray=0.35)


def footer(page: Page, supplier: Supplier, number: int = 1, count: int = 1):
    page.line(56, 78, A4[0] - 56, 78)
    lines = [
        f"{supplier.name} · {supplier.street} · {supplier.city}",
        f"{supplier.register} · {supplier.managing} · USt-IdNr. {supplier.vat_id}",
        f"{supplier.bank} · IBAN {supplier.iban} · BIC {supplier.bic}",
    ]
    for index, line in enumerate(lines):
        page.text(56, 64 - index * 11, line, 7.5, gray=0.35)
    if count > 1:
        page.right(A4[0] - 56, 64, f"Seite {number} von {count}", 7.5)


def invoice_pages(invoice: Invoice, rows_per_page: int = 18):
    supplier = invoice.supplier
    chunks = [invoice.items[i:i + rows_per_page] for i in range(0, len(invoice.items), rows_per_page)] or [[]]
    pages = []
    position = 0
    for page_index, chunk in enumerate(chunks):
        page = Page()
        letterhead(page, supplier, 780)
        y = 700
        if page_index == 0:
            page.text(56, 712, f"{supplier.name} · {supplier.street} · {supplier.city}", 7, gray=0.4)
            for index, line in enumerate(CUSTOMER):
                page.text(56, 696 - index * 13, line, 10)
            meta = [
                ("Rechnungsnummer", invoice.number),
                ("Rechnungsdatum", invoice.date),
                ("Leistungszeitraum", invoice.period),
                ("Kundennummer", invoice.customer_number),
                ("Ihre USt-IdNr.", CUSTOMER_VAT_ID),
            ]
            for index, (label, value) in enumerate(meta):
                page.text(340, 696 - index * 13, label, 9, gray=0.35)
                page.right(A4[0] - 56, 696 - index * 13, value, 9)
            page.text(56, 600, invoice.title, 18, bold=True)
            y = 575
            for line in invoice.extra_lines:
                page.text(56, y, line, 9.5)
                y -= 13
            y -= 6
        else:
            page.text(56, 720, f"{invoice.title} {invoice.number} · Fortsetzung", 11, bold=True)
            y = 690
        # Table head.
        page.box(56, y - 4, A4[0] - 112, 16)
        for x, label, align in [(60, "Pos.", "l"), (92, "Beschreibung", "l"), (360, "Menge", "r"),
                                (425, "Einzelpreis", "r"), (470, "USt", "r"), (A4[0] - 60, "Gesamt", "r")]:
            (page.text if align == "l" else page.right)(x, y, label, 8.5, bold=True)
        y -= 20
        for item in chunk:
            position += 1
            page.text(60, y, str(position), 9)
            page.text(92, y, item.text, 9)
            page.right(360, y, f"{amount(item.quantity)} {item.unit}", 9)
            page.right(425, y, money(item.price), 9)
            page.right(470, y, f"{item.rate} %", 9)
            page.right(A4[0] - 60, y, money(item.net), 9)
            y -= 15
        last = page_index == len(chunks) - 1
        if last:
            y -= 6
            page.line(330, y + 8, A4[0] - 56, y + 8)
            net = sum((item.net for item in invoice.items), Decimal("0"))
            page.text(330, y - 4, "Summe netto", 9.5)
            page.right(A4[0] - 60, y - 4, money(net), 9.5)
            y -= 18
            gross = net
            for rate in sorted({item.rate for item in invoice.items}):
                base = sum((item.net for item in invoice.items if item.rate == rate), Decimal("0"))
                tax = (base * rate / 100).quantize(Decimal("0.01"), ROUND_HALF_UP)
                gross += tax
                page.text(330, y - 4, f"zzgl. {rate} % USt auf {money(base)}", 9.5)
                page.right(A4[0] - 60, y - 4, money(tax), 9.5)
                y -= 16
            page.line(330, y + 6, A4[0] - 56, y + 6, width=1, gray=0)
            page.text(330, y - 8, "Rechnungsbetrag", 11, bold=True)
            page.right(A4[0] - 60, y - 8, money(gross), 11, bold=True)
            y -= 40
            if invoice.direct_debit:
                page.text(56, y, f"Der Betrag wird am {invoice.due} per SEPA-Lastschrift von Ihrem Konto eingezogen.", 9.5)
                page.text(56, y - 13, "Mandatsreferenz NH-55021-01 · Gläubiger-ID DE98ZZZ09999999999", 9.5)
            else:
                page.text(56, y, f"Zahlbar ohne Abzug bis zum {invoice.due} auf das unten genannte Konto.", 9.5)
                page.text(56, y - 13, f"Bitte geben Sie als Verwendungszweck die Rechnungsnummer {invoice.number} an.", 9.5)
            if invoice.note:
                page.text(56, y - 32, invoice.note, 9.5)
        footer(page, supplier, page_index + 1, len(chunks))
        pages.append(page)
    return pages


def invoices():
    d = Decimal
    return {
        "RE-2026-11-4711_Kaiser_Buerobedarf.pdf": Invoice(
            KAISER, "RE-2026-11-4711", "16.11.2026", "02.11.2026 – 13.11.2026", "K-10442",
            [
                Item("Kopierpapier A4, 80 g/m², 500 Blatt", d(10), "Pak.", d("4.29"), 19),
                Item("Kugelschreiber blau, 10 Stück", d(3), "Pak.", d("6.90"), 19),
                Item("Ordner A4, breit, grau", d(12), "St.", d("2.49"), 19),
                Item("Toner schwarz für Laserdrucker LX-200", d(2), "St.", d("64.00"), 19),
                Item("Haftnotizen 76 x 76 mm, 12 Blöcke", d(2), "Pak.", d("8.95"), 19),
                Item("Lieferpauschale", d(1), "", d("5.90"), 19),
            ],
            "30.11.2026",
        ),
        "NetHost_Rechnung_2026-11.pdf": Invoice(
            NETHOST, "NH-2026-118204", "01.11.2026", "01.11.2026 – 30.11.2026", "NH-55021",
            [
                Item("Managed Server M (4 vCPU, 16 GB RAM)", d(1), "Mon.", d("49.00"), 19),
                Item("Zusätzlicher Speicher, 200 GB SSD", d(2), "Mon.", d("8.00"), 19),
                Item("Domain muster-gmbh.example", d(1), "Mon.", d("1.20"), 19),
                Item("Tägliches Backup, 30 Tage", d(1), "Mon.", d("9.50"), 19),
            ],
            "15.11.2026",
            direct_debit=True,
        ),
        "Fachverlag_Weber_RE-88213.pdf": Invoice(
            WEBER, "88213", "10.11.2026", "Lieferung am 10.11.2026", "W-7781",
            [
                Item("Handbuch Umsatzsteuer 2026", d(1), "St.", d("89.00"), 7),
                Item("Praxisleitfaden GoBD, 3. Auflage", d(2), "St.", d("39.90"), 7),
                Item("Versand", d(1), "", d("4.95"), 19),
            ],
            "24.11.2026",
        ),
        "Elektro_Schulz_Rechnung_1142.pdf": Invoice(
            SCHULZ, "1142", "12.11.2026", "03.11.2026 – 07.11.2026", "S-2026-031",
            [Item(text, d(q), unit, d(p), 19) for text, q, unit, p in [
                ("Arbeitszeit Elektromeister", 14, "Std.", "68.00"),
                ("Arbeitszeit Geselle", 22, "Std.", "52.00"),
                ("Anfahrtspauschale", 5, "", "35.00"),
                ("NYM-J 3x1,5 mm², Ring 100 m", 3, "Ring", "79.90"),
                ("NYM-J 5x2,5 mm², Ring 50 m", 1, "Ring", "112.40"),
                ("Schalterprogramm reinweiß, Wechselschalter", 18, "St.", "7.85"),
                ("Steckdose mit Klappdeckel, IP44", 12, "St.", "9.60"),
                ("Unterputzdose tief, 60 mm", 40, "St.", "0.89"),
                ("LED-Panel 62 x 62 cm, 36 W, neutralweiß", 16, "St.", "54.00"),
                ("FI/LS-Schalter B16, 30 mA", 6, "St.", "39.50"),
                ("Leitungsschutzschalter B16", 10, "St.", "6.40"),
                ("Verteilerkasten 3-reihig, Aufputz", 1, "St.", "148.00"),
                ("Kabelkanal 40 x 60 mm, 2 m", 24, "St.", "8.30"),
                ("Netzwerkdose Cat. 6a, 2-fach", 14, "St.", "18.90"),
                ("Patchkabel Cat. 6a, 2 m", 20, "St.", "3.40"),
                ("Datenkabel Cat. 7, Ring 100 m", 2, "Ring", "96.00"),
                ("Messung und Prüfprotokoll nach DIN VDE 0100-600", 1, "", "180.00"),
                ("Bewegungsmelder Decke, 360°", 6, "St.", "32.50"),
                ("Notleuchte Rettungsweg, LED", 4, "St.", "67.80"),
                ("Erdungsklemme, Kupfer", 10, "St.", "2.95"),
                ("Kleinmaterial (Dübel, Schrauben, Klemmen)", 1, "Pausch.", "46.00"),
                ("Entsorgung Altmaterial", 1, "Pausch.", "25.00"),
                ("Verlegung Leerrohr M25, je Meter", 85, "m", "4.20"),
                ("Durchbruch Trockenbauwand", 9, "St.", "14.00"),
                ("Brandschutzabschottung, je Durchbruch", 9, "St.", "21.50"),
                ("Beschriftung Verteiler und Dosen", 1, "Pausch.", "38.00"),
                ("Inbetriebnahme Netzwerk, je Port", 28, "St.", "6.00"),
                ("Dokumentation Bestandsplan", 1, "", "95.00"),
                ("Arbeitszeit Elektromeister, Abnahme", 2, "Std.", "68.00"),
                ("Hubarbeitsbühne, Tagesmiete", 2, "Tag", "120.00"),
                ("Zuschlag Arbeiten nach 18 Uhr", 6, "Std.", "18.00"),
                ("Anfahrt Nachtermin", 1, "", "35.00"),
                ("Ersatzteil Vorschaltgerät", 3, "St.", "22.70"),
                ("Leuchtmittel LED E27, 10 W", 20, "St.", "4.15"),
                ("Abdeckrahmen 3-fach", 8, "St.", "5.95"),
                ("Fehlersuche Altinstallation", 3, "Std.", "68.00"),
                ("Zählerschrank-Umbau, Material", 1, "Pausch.", "210.00"),
                ("Schlussreinigung Arbeitsbereich", 1, "Pausch.", "30.00"),
                ("Abschlussbesprechung vor Ort", 1, "Std.", "68.00"),
                ("Garantieverlängerung LED-Panels, 5 Jahre", 16, "St.", "6.50"),
                ("Fahrtkosten Materialbeschaffung", 2, "", "25.00"),
                ("Prüfplakette", 1, "", "4.00"),
            ]],
            "26.11.2026",
            extra_lines=["Bauvorhaben: Umbau Büroetage, Musterstraße 1, 3. OG"],
        ),
        "Rechnung_Bürobedarf_März_Größe.pdf": Invoice(
            KAISER, "RE-2026-11-4790", "17.11.2026", "17.11.2026", "K-10442",
            [
                Item("Schreibtischstuhl Größe L, ergonomisch", d(2), "St.", d("289.00"), 19),
                Item("Fußstütze, höhenverstellbar", d(2), "St.", d("34.50"), 19),
                Item("Montage und Einweisung", d(1), "", d("45.00"), 19),
            ],
            "01.12.2026",
        ),
        "scan_ohne_endung": Invoice(
            NETHOST, "NH-2026-118911", "17.11.2026", "17.11.2026", "NH-55021",
            [Item("SSL-Zertifikat Wildcard, 1 Jahr", d(1), "St.", d("119.00"), 19)],
            "01.12.2026",
        ),
    }


def receipt(path: Path):
    """A small fuel receipt: a Kleinbetragsrechnung (§ 33 UStDV), no customer, gross with the rate."""
    page = Page((227, 420))
    lines = [
        ("Tankstelle Am Südkreuz", 11, True), ("Sachsendamm 100, 10829 Berlin", 8, False),
        ("St.-Nr. 37/123/45678", 8, False), ("", 8, False),
        ("14.11.2026  17:42   Beleg 004711", 8, False), ("", 8, False),
        ("Super E10     42,31 l x 1,749", 9, False), ("              =  74,00 €", 9, False),
        ("", 8, False), ("Summe EUR              74,00", 10, True),
        ("darin 19 % MwSt.       11,82", 8, False), ("Netto                  62,18", 8, False), ("", 8, False),
        ("Kartenzahlung girocard", 8, False), ("Vielen Dank für Ihren Besuch!", 8, False),
    ]
    y = 390
    for text, size, bold in lines:
        page.text(16, y, text, size, bold)
        y -= size + 6
    write_pdf(path, [page], "Tankquittung")


def letter(path: Path, title: str, paragraphs, size=A4, sender="Kaiser Bürobedarf GmbH"):
    page = Page(size)
    page.text(56, size[1] - 70, sender, 16, bold=True)
    page.text(56, size[1] - 110, title, 18, bold=True)
    y = size[1] - 140
    for paragraph in paragraphs:
        page.text(56, y, paragraph, 10)
        y -= 16
    write_pdf(path, [page], title)


def delivery_note(path: Path):
    """A landscape page: a delivery note, which is no invoice."""
    page = Page(A4_LANDSCAPE)
    letterhead(page, KAISER, 540)
    page.text(56, 480, "Lieferschein LS-2026-3381 zu Auftrag A-77120", 16, bold=True)
    page.text(56, 460, "Lieferung an: Muster GmbH, Musterstraße 1, 10115 Berlin · Lieferdatum 13.11.2026", 10)
    y = 420
    for text in ["Kopierpapier A4, 80 g/m² · 10 Pak.", "Ordner A4, breit, grau · 12 St.",
                 "Toner schwarz LX-200 · 2 St.", "Haftnotizen 76 x 76 mm · 2 Pak."]:
        page.text(56, y, text, 11)
        y -= 18
    page.text(56, 260, "Ware vollständig und unbeschädigt erhalten:  ____________________________", 10)
    page.text(56, 240, "Kein Rechnungsdokument. Die Rechnung folgt gesondert.", 9, gray=0.35)
    write_pdf(path, [page], "Lieferschein")


# The upload limit of the app (frontend upload.ts, backend DocumentIntake): 20 MiB.
LIMIT = 20 * 1024 * 1024


def scanned(path: Path, title: str, size: int, over: bool = False):
    """A scanned bundle, one page image as a scanner stores it: the largest file of at most `size`
    bytes, or with `over` the smallest one larger than it."""
    width = 2480
    row = width * 3
    # Paper-coloured noise compresses no better than a real scan; stored as is, compressed it
    # would come out smaller than a scan of that size.
    noise = random.Random(title).randbytes(size + 2 * row).translate(bytes(235 + b % 20 for b in range(256)))

    def build(rows):
        page = Page()
        page.image("Scan", 0, 0, A4[0], A4[1], width, rows, noise[: rows * row], compress=False)
        page.text(56, 780, title, 14, bold=True)
        return write_pdf(path, [page], title)

    rows = max(1, (size - len(build(1))) // row + 1)
    while len(build(rows)) > size:
        rows -= 1
    if over:
        build(rows + 1)


def jpeg(path: Path):
    """A photo of a receipt as a phone takes it: a JPEG, not a PDF (a 1 x 1 pixel stands in for it)."""
    path.write_bytes(bytes.fromhex(
        "ffd8ffe000104a46494600010100000100010000ffdb004300080606070605080707070909080a0c140d0c0b0b0c1912"
        "130f141d1a1f1e1d1a1c1c20242e2720222c231c1c2837292c30313434341f27393d38323c2e333432ffc0000b080001"
        "000101011100ffc4001f0000010501010101010100000000000000000102030405060708090a0bffc400b51000020103"
        "03020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f024336272"
        "82090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475"
        "767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9"
        "cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9faffda0008010100003f00fbd3ffd9"
    ))


DEFAULT_OUT = Path(__file__).parent / "out"


def main(out: Path):
    if out.exists() and any(out.iterdir()):
        # Cleared only when it is our own folder: a folder given by mistake keeps its files.
        if out.resolve() != DEFAULT_OUT.resolve():
            sys.exit(f"{out} is not empty: give a new or empty folder.")
        shutil.rmtree(out)
    out.mkdir(parents=True)

    # A. Invoices of the suppliers to Muster GmbH.
    for name, invoice in invoices().items():
        write_pdf(out / name, invoice_pages(invoice), f"{invoice.title} {invoice.number}")
    receipt(out / "Tankquittung_Suedkreuz_14-11.pdf")

    # B. What uploading checks.
    original = out / "RE-2026-11-4711_Kaiser_Buerobedarf.pdf"
    # The same bytes: found to be a copy.
    shutil.copyfile(original, out / "RE-2026-11-4711_Kaiser_Buerobedarf (1).pdf")
    # The same invoice in another file: not found, which is what the check of the bytes can do.
    again = invoices()["RE-2026-11-4711_Kaiser_Buerobedarf.pdf"]
    write_pdf(out / "RE-2026-11-4711_Kaiser_Buerobedarf_neu_gescannt.pdf", invoice_pages(again),
              f"{again.title} {again.number}", salt="neu gescannt")
    scanned(out / "Jahresordner_2025_gescannt.pdf", "Jahresordner 2025, gescannt", 22_000_000)
    scanned(out / "Sammelscan_knapp_unter_20MB.pdf", "Sammelscan, knapp unter 20 MB", LIMIT)
    scanned(out / "Sammelscan_knapp_ueber_20MB.pdf", "Sammelscan, knapp über 20 MB", LIMIT, over=True)
    jpeg(out / "Foto_Quittung.jpg")
    (out / "Rechnung_angeblich.pdf").write_text(
        "Dies ist keine PDF-Datei, sondern Text mit der Endung .pdf.\n", encoding="utf-8")
    long_name = invoices()["RE-2026-11-4711_Kaiser_Buerobedarf.pdf"]
    long_name.number = "RE-2026-11-4801"
    long_name.items = long_name.items[:2]
    write_pdf(
        out / "Eingangsrechnung_Generalunternehmer_Baustelle_Musterstraße_123_Abschlagszahlung_Nr_7_von_12.pdf",
        invoice_pages(long_name), "Rechnung RE-2026-11-4801")

    # C. For the window and the trash.
    letter(out / "Newsletter_November.pdf", "Unsere Angebote im November",
           ["Liebe Kundinnen und Kunden,", "",
            "im November erhalten Sie 15 % Rabatt auf alle Ordner und Schreibwaren.",
            "Der Gutschein gilt bis zum 30.11.2026 im Onlineshop.", "",
            "Dies ist ein Newsletter und keine Rechnung."])
    # Numbers of their own, so they are never taken for a copy of another sample invoice.
    cut = invoices()["Fachverlag_Weber_RE-88213.pdf"]
    cut.number = "88290"
    broken = write_pdf(out / "Defekt_abgeschnitten.pdf", invoice_pages(cut), "Rechnung 88290")
    (out / "Defekt_abgeschnitten.pdf").write_bytes(broken[: len(broken) * 6 // 10])
    locked = invoices()["NetHost_Rechnung_2026-11.pdf"]
    locked.number = "NH-2026-118650"
    write_pdf(out / "Verschluesselt_Passwort.pdf", invoice_pages(locked), "Rechnung NH-2026-118650",
              password="rechnum")
    delivery_note(out / "Lieferschein_quer.pdf")

    for path in sorted(out.iterdir()):
        print(f"{path.stat().st_size / 1_000_000:7.2f} MB  {path.name}")


if __name__ == "__main__":
    main(Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_OUT)
