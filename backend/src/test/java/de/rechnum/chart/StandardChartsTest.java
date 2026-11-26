package de.rechnum.chart;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.chart.StandardChart.Account;
import de.rechnum.chart.StandardChart.Category;
import de.rechnum.chart.StandardChart.Direction;
import java.util.List;
import java.util.Set;
import java.util.function.UnaryOperator;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

/** rechnum's standard SKR 03 (ADR 0055), as the account search will read it. */
class StandardChartsTest {

    private final StandardChart skr03 = new StandardCharts(JsonMapper.builder().build()).skr03();

    @Test
    void shipsSkr03WithEachAccountDescribedAndCategorised() {
        assertThat(skr03.name()).isEqualTo("SKR03");
        assertThat(skr03.version()).isEqualTo(1);
        assertThat(skr03.accounts()).hasSize(1097);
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
        assertThat(skr03.accounts())
                .flatExtracting(Account::notFor)
                .allMatch(example -> example.chars().filter(c -> c == '(').count()
                        == example.chars().filter(c -> c == ')').count());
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

    // A wrong file stops the application rather than proposing wrong accounts.
    @Test
    void refusesAChartAnAccountSearchCannotRelyOn() {
        assertRefused(chart -> withAccounts(chart, List.of(account("493"))), "no four-digit number");
        assertRefused(chart -> withAccounts(chart, List.of(account("4930"), account("4930"))), "a number twice");
        assertRefused(
                chart -> withAccounts(
                        chart,
                        List.of(new Account(
                                "4930", "Bürobedarf", "TRAVEL", "Büro", List.of("Papier"), List.of("x"), false))),
                "no category of the chart");
        assertRefused(
                chart -> withAccounts(
                        chart,
                        List.of(new Account("4930", "Bürobedarf", "EXPENSE", "Büro", List.of(), List.of("x"), false))),
                "no examples");
        assertRefused(
                chart -> withAccounts(
                        chart,
                        List.of(new Account("4930", " ", "EXPENSE", "Büro", List.of("Papier"), List.of("x"), false))),
                "no name or description");
        assertRefused(chart -> withAccounts(chart, List.of()), "no accounts");
    }

    // Checked as it is read, so a wrong file stops the application where it starts.
    @Test
    void checksAChartAsItIsRead() {
        assertThatThrownBy(() -> StandardCharts.read(JsonMapper.builder().build(), "charts/broken.json"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("a number twice");
    }

    private void assertRefused(UnaryOperator<StandardChart> broken, String why) {
        assertThatThrownBy(() -> StandardCharts.check(broken.apply(skr03), "charts/test.json"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining(why);
    }

    private static StandardChart withAccounts(StandardChart chart, List<Account> accounts) {
        return new StandardChart(
                chart.name(), chart.version(), chart.automaticCheckedAgainstDatev(), chart.categories(), accounts);
    }

    private static Account account(String number) {
        return new Account(number, "Bürobedarf", "EXPENSE", "Büro", List.of("Papier"), List.of("Möbel (0420)"), false);
    }
}
