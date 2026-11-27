package de.rechnum.chart;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.chart.StandardChart.Account;
import de.rechnum.chart.StandardChart.Category;
import de.rechnum.chart.StandardChart.Direction;
import de.rechnum.chart.StandardChart.InvoiceKind;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

/** rechnum's standard SKR 03 (ADR 0055), as the account search will read it. */
class StandardChartsTest {

    private final JsonMapper json = JsonMapper.builder().build();
    private final StandardChart skr03 = new StandardCharts(json).skr03();

    // DATEV's numbers, names and automatic accounts (AV, AM) as of January 2026; the descriptions and examples are
    // rechnum's.
    @Test
    void shipsSkr03AsDatevNumbersAndNamesItsAccounts() {
        assertThat(skr03.name()).isEqualTo("SKR03");
        assertThat(skr03.version()).isEqualTo(2);
        assertThat(skr03.accounts()).hasSize(1101);

        assertThat(account("4650").name()).isEqualTo("Bewirtungskosten");
        assertThat(account("4920").name()).isEqualTo("Telefon");
        assertThat(account("4830").name())
                .isEqualTo("Abschreibungen auf Sachanlagen (ohne AfA auf Fahrzeuge und Gebäude)");
        assertThat(account("1371").name())
                .isEqualTo("Verrechnungskonto Gewinnermittlung § 4 Abs. 3 EStG, nicht ergebniswirksam");
        assertThat(account("3400").automatic()).isTrue();
        assertThat(account("8400").automatic()).isTrue();
        assertThat(account("4930").automatic()).isFalse();
        // Accounts DATEV no longer has in 2026, such as the 16 % rates of 2020.
        assertThat(skr03.accounts()).extracting(Account::number).doesNotContain("3340", "8330", "0001");

        var office = account("4930");
        assertThat(office.name()).isEqualTo("Bürobedarf");
        assertThat(office.category()).isEqualTo("EXPENSE");
        assertThat(office.fitsFor()).isNotEmpty();
        assertThat(skr03.accounts()).flatExtracting(Account::notFor).allMatch(StandardChartsTest::bracketsClosed);
    }

    // The product owner's rule: an account's texts say what it is and is not for, never which other account to take.
    @Test
    void noAccountSendsToAnotherAccount() {
        var numbers = skr03.accounts().stream().map(Account::number).collect(Collectors.toSet());
        for (var account : skr03.accounts()) {
            var texts = new ArrayList<String>(account.fitsFor());
            texts.addAll(account.notFor());
            texts.add(account.description());
            for (var text : texts) {
                var mentioned =
                        Pattern.compile("(?<![\\d.,§/])\\b\\d{4}\\b(?![.,]\\d)").matcher(text);
                while (mentioned.find()) {
                    // A year is one of this century, never in brackets or after "Konto", which is how texts send.
                    var before = text.substring(0, mentioned.start()).stripTrailing();
                    var year = mentioned.group().matches("20\\d{2}")
                            && !before.endsWith("(")
                            && !before.endsWith("Konto")
                            && !before.endsWith("Konten");
                    assertThat(year || !numbers.contains(mentioned.group()))
                            .as("%s names account %s: %s", account.number(), mentioned.group(), text)
                            .isTrue();
                }
            }
        }
    }

    // Each category says in which direction and for which kinds of invoice its accounts are candidates; the accounts
    // booked by rules or other entries are candidates for none.
    @Test
    void eachCategorySaysWhichInvoicesItAppliesTo() {
        // A Gutschrift is a self-billing credit note, an invoice its customer writes, as call A reads it.
        var normal = List.of(
                InvoiceKind.RECHNUNG, InvoiceKind.SCHLUSSRECHNUNG, InvoiceKind.QUITTUNG, InvoiceKind.GUTSCHRIFT);
        var advance = List.of(InvoiceKind.ANZAHLUNGSRECHNUNG, InvoiceKind.ABSCHLAGSRECHNUNG);
        var fixedAssets = new ArrayList<>(normal);
        fixedAssets.addAll(advance);
        var incoming = List.of(Direction.INCOMING);
        var outgoing = List.of(Direction.OUTGOING);
        var correction = List.of(InvoiceKind.RECHNUNGSKORREKTUR);
        assertThat(skr03.categories())
                .containsExactly(
                        new Category("EXPENSE", "Ausgabe", incoming, normal),
                        new Category("FIXED_ASSET", "Anlagevermögen", incoming, fixedAssets),
                        new Category("REVENUE", "Einnahme", outgoing, normal),
                        new Category("PREPAYMENT_MADE", "Geleistete Anzahlungen", incoming, advance),
                        new Category("PREPAYMENT_RECEIVED", "Erhaltene Anzahlungen", outgoing, advance),
                        new Category("REDUCTION_RECEIVED", "Erhaltene Minderungen", incoming, correction),
                        new Category("REDUCTION_GRANTED", "Gewährte Minderungen", outgoing, correction),
                        new Category(
                                "OTHER_BALANCE",
                                "Sonstige Vermögens- und Schuldposten",
                                List.of(Direction.INCOMING, Direction.OUTGOING),
                                normal),
                        new Category("NOT_FOR_POSITIONS", "Kein Positionskonto", List.of(), List.of()));
        // Booked by rules or other entries: the bank, VAT, depreciation, payroll, cash discounts at payment.
        assertThat(List.of("1200", "1576", "4830", "4120", "3736", "1600"))
                .allMatch(number -> account(number).category().equals("NOT_FOR_POSITIONS"));
        // Low-value assets go straight to costs from the invoice; a vehicle is a fixed asset.
        assertThat(account("4855").category()).isEqualTo("EXPENSE");
        assertThat(account("0320").category()).isEqualTo("FIXED_ASSET");
        // Among the fixed assets by its number, but what a cooperative's members still owe on their shares.
        assertThat(account("0005").category()).isEqualTo("NOT_FOR_POSITIONS");
        assertThat(account("4138").category()).isEqualTo("EXPENSE");
    }

    // Read by everyone, so no one can change it for the others.
    @Test
    void theChartCannotBeChangedByWhoReadsIt() {
        assertThatThrownBy(() -> skr03.accounts().clear()).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> skr03.accounts().getFirst().fitsFor().clear())
                .isInstanceOf(UnsupportedOperationException.class);
    }

    // Checked as it is read, so a wrong file stops the application where it starts; strictly, as a misspelled key
    // would be read as nothing; and as the version its name says.
    @Test
    void checksAChartAsItIsRead() {
        assertThatThrownBy(() -> StandardCharts.read(json, "BROKEN", 1))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("a number twice");
        assertThatThrownBy(() -> StandardCharts.read(json, "MISSPELLED", 1))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("is not built as a chart")
                .hasMessageContaining("automatic");
        assertThatThrownBy(() -> StandardCharts.read(json, "ELSEWHERE", 2))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("holds ELSEWHERE version 1");
    }

    @Test
    void refusesAccountsAnAccountSearchCannotRelyOn() {
        assertRefused(List.of(account("493", "Bürobedarf", "Büro", "Möbel (0420)")), "no four-digit number");
        assertRefused(List.of(account("4930", "EXPENSE"), account("4930", "EXPENSE")), "a number twice");
        assertRefused(
                List.of(new Account("4930", "Bürobedarf", "TRAVEL", "Büro", List.of("Papier"), List.of("x"), false)),
                "no category of the chart");
        assertRefused(List.of(account("4930", " ", "Büro", "x")), "no name or description");
        assertRefused(List.of(account("4930", "Bürobedarf", " ", "x")), "no name or description");
        assertRefused(List.of(account("4930", "Geschäfts-", "Büro", "x")), "a name cut off");
        assertRefused(List.of(account("4930", "Büro  bedarf", "Büro", "x")), "a text not written as kept");
        assertRefused(List.of(account("4930", "Bürobedarf", "Büro ", "x")), "a text not written as kept");
        assertRefused(List.of(account("4930", "Bürobedarf", "Büro", " x")), "a text not written as kept");
        assertRefused(
                List.of(new Account("4930", "Bürobedarf", "EXPENSE", "Büro", List.of(), List.of("x"), false)),
                "no examples");
        assertRefused(
                List.of(new Account("4930", "Bürobedarf", "EXPENSE", "Büro", List.of("Papier"), List.of(), false)),
                "no examples");
        assertRefused(List.of(), "no accounts");
    }

    @Test
    void refusesCategoriesThatWouldLeaveAccountsOut() {
        var expense = new Category("EXPENSE", "Ausgabe", List.of(Direction.INCOMING), List.of(InvoiceKind.RECHNUNG));
        var none = new Category("NOT_FOR_POSITIONS", "Kein Positionskonto", List.of(), List.of());
        assertRefusedChart(chart(List.of(expense, expense), 1), "category EXPENSE twice");
        assertRefusedChart(
                chart(
                        List.of(new Category(
                                "EXPENSE", " ", List.of(Direction.INCOMING), List.of(InvoiceKind.RECHNUNG))),
                        1),
                "no name");
        assertRefusedChart(
                chart(List.of(new Category("EXPENSE", "Ausgabe", List.of(), List.of(InvoiceKind.RECHNUNG))), 1),
                "directions without kinds, or kinds without");
        assertRefusedChart(
                chart(List.of(new Category("EXPENSE", "Ausgabe", List.of(Direction.INCOMING), List.of())), 1),
                "directions without kinds, or kinds without");
        assertRefusedChart(
                new StandardChart("TEST", 1, "a test", List.of(none), List.of(account("4930", "NOT_FOR_POSITIONS"))),
                "proposes no account for a RECHNUNG incoming");
        // Every kind of invoice in each direction needs a category its positions can be described in.
        assertRefusedChart(chart(List.of(expense), 1), "proposes no account for a SCHLUSSRECHNUNG incoming");
        assertRefusedChart(chart(List.of(expense), 0), "no version");
    }

    private void assertRefused(List<Account> accounts, String why) {
        assertRefusedChart(new StandardChart(skr03.name(), 1, skr03.source(), skr03.categories(), accounts), why);
    }

    private static void assertRefusedChart(StandardChart chart, String why) {
        assertThatThrownBy(() -> StandardCharts.check(chart, "charts/test-v1.json"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining(why);
    }

    private static StandardChart chart(List<Category> categories, int version) {
        return new StandardChart("TEST", version, "a test", categories, List.of(account("4930", "EXPENSE")));
    }

    private Account account(String number) {
        return skr03.accounts().stream()
                .filter(account -> account.number().equals(number))
                .findFirst()
                .orElseThrow();
    }

    private static Account account(String number, String category) {
        return new Account(number, "Bürobedarf", category, "Büro", List.of("Papier"), List.of("Möbel"), false);
    }

    private static Account account(String number, String name, String description, String notFor) {
        return new Account(number, name, "EXPENSE", description, List.of("Papier"), List.of(notFor), false);
    }

    // Each bracket closed after it opens, nested ones too.
    private static boolean bracketsClosed(String example) {
        var depth = 0;
        for (var c : example.toCharArray()) {
            depth += c == '(' ? 1 : c == ')' ? -1 : 0;
            if (depth < 0) {
                return false;
            }
        }
        return depth == 0;
    }
}
