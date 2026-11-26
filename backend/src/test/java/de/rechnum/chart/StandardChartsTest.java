package de.rechnum.chart;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.chart.StandardChart.Account;
import de.rechnum.chart.StandardChart.Category;
import de.rechnum.chart.StandardChart.Direction;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

/** rechnum's standard SKR 03 (ADR 0055), as the account search will read it. */
class StandardChartsTest {

    private final JsonMapper json = JsonMapper.builder().build();
    private final StandardChart skr03 = new StandardCharts(json).skr03();

    @Test
    void shipsSkr03WithEachAccountDescribedAndCategorised() {
        assertThat(skr03.name()).isEqualTo("SKR03");
        assertThat(skr03.version()).isEqualTo(1);
        // AutoFin's 1,097, but four whose names its source cut off (#471).
        assertThat(skr03.accounts()).hasSize(1093);
        assertThat(skr03.accounts()).extracting(Account::number).doesNotContain("0038", "0120", "0180", "3970");
        // Not yet checked against DATEV's (#471): the booking key may not rely on it before.
        assertThat(skr03.automaticCheckedAgainstDatev()).isFalse();

        var office = skr03.accounts().stream()
                .filter(account -> account.number().equals("4930"))
                .findFirst()
                .orElseThrow();
        assertThat(office.name()).isEqualTo("Bürobedarf");
        assertThat(office.category()).isEqualTo("EXPENSE");
        assertThat(office.fitsFor()).hasSizeGreaterThanOrEqualTo(5);
        // A counter-example keeps its brackets whole: split at the commas between examples only.
        assertThat(skr03.accounts()).flatExtracting(Account::notFor).allMatch(StandardChartsTest::bracketsClosed);
    }

    // rechnum's three categories for now, each saying which invoices its accounts are candidates for.
    @Test
    void eachCategorySaysWhichInvoicesItAppliesTo() {
        assertThat(skr03.categories())
                .containsExactly(
                        new Category("EXPENSE", "Ausgabe", Set.of(Direction.INCOMING)),
                        new Category("REVENUE", "Einnahme", Set.of(Direction.OUTGOING)),
                        new Category(
                                "BALANCE_OTHER",
                                "Bilanz und Sonstiges",
                                Set.of(Direction.INCOMING, Direction.OUTGOING)));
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
        assertRefused(List.of(account("4930"), account("4930")), "a number twice");
        assertRefused(
                List.of(new Account("4930", "Bürobedarf", "TRAVEL", "Büro", List.of("Papier"), List.of("x"), false)),
                "no category of the chart");
        assertRefused(List.of(account("4930", " ", "Büro", "x")), "no name or description");
        assertRefused(List.of(account("4930", "Bürobedarf", " ", "x")), "no name or description");
        assertRefused(List.of(account("4930", "Geschäfts-", "Büro", "x")), "a name cut off");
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
        var expense = new Category("EXPENSE", "Ausgabe", Set.of(Direction.INCOMING));
        assertRefusedChart(chart(List.of(expense, expense), 1), "category EXPENSE twice");
        assertRefusedChart(chart(List.of(new Category("EXPENSE", "Ausgabe", Set.of())), 1), "no name or invoices");
        assertRefusedChart(chart(List.of(expense), 0), "no version");
    }

    private void assertRefused(List<Account> accounts, String why) {
        assertRefusedChart(
                new StandardChart(skr03.name(), 1, skr03.source(), false, skr03.categories(), accounts), why);
    }

    private static void assertRefusedChart(StandardChart chart, String why) {
        assertThatThrownBy(() -> StandardCharts.check(chart, "charts/test-v1.json"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining(why);
    }

    private static StandardChart chart(List<Category> categories, int version) {
        return new StandardChart("TEST", version, "a test", false, categories, List.of(account("4930")));
    }

    private static Account account(String number) {
        return account(number, "Bürobedarf", "Büro", "Möbel (0420)");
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
