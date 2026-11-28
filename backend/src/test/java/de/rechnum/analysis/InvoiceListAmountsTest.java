package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import java.io.IOException;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The invoice list with call B's facts (#429): the gross amount, the currency, the due and cash discount dates, the
 * payment and the tax case, filtered, counted and summed, on invoices a run of the worker made from the sample
 * documents with the recorded model. Due dates are set relative to today in Germany, so the payment states hold on any
 * day the test runs.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class InvoiceListAmountsTest {

    private static final String CASH_DISCOUNT = "Kaiser_RE-2026-11-4820_Skonto.pdf";
    private static final String WRONG_SUM = "Kaiser_RE-2026-11-4833_Rechenfehler.pdf";
    private static final String REVERSE_CHARGE = "Datastroom_Invoice_2026-1107_Reverse_Charge.pdf";
    private static final String DOLLARS = "Brightlane_Invoice_USD.pdf";
    private static final String PAID = "Lindenhof_Bewirtung_2026-11-20.pdf";
    private static final String REFUND = "Kaiser_Rechnungskorrektur_zu_RE-2026-11-4711.pdf";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private AnalysisWorker worker;

    @Autowired
    private JsonMapper json;

    private Member viewer;
    private final Map<String, UUID> invoices = new LinkedHashMap<>();
    private final LocalDate today = LocalDate.now(ZoneId.of("Europe/Berlin"));

    @BeforeEach
    void invoices() throws IOException {
        var fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
        var organization = fixtures.organization();
        var accountant = fixtures.member(organization, "ACCOUNTANT");
        viewer = fixtures.member(organization, "VIEWER");
        for (var sample : List.of(CASH_DISCOUNT, WRONG_SUM, REVERSE_CHARGE, DOLLARS, PAID, REFUND)) {
            var document = fixtures.upload(
                    accountant, sample, new ClassPathResource("analysis/samples/" + sample).getContentAsByteArray());
            worker.work();
            // The accounts' doubts aside, as a person clears them: this is about the reading (ADR 0053).
            fixtures.accountsRight(document);
            invoices.put(
                    sample,
                    superuser
                            .sql("select id from invoices where document_id = ?")
                            .param(document)
                            .query(UUID.class)
                            .single());
        }
        // Today relative: a cash discount in three days, due later; one due tomorrow; one overdue; a refund overdue.
        date(CASH_DISCOUNT, "payment.dueDate", today.plusDays(23));
        date(CASH_DISCOUNT, "payment.discountDate", today.plusDays(3));
        date(WRONG_SUM, "payment.dueDate", today.plusDays(1));
        date(REVERSE_CHARGE, "payment.dueDate", today.minusDays(10));
        date(REFUND, "payment.dueDate", today.minusDays(2));
    }

    @Test
    void eachRowSaysTheAmountTheDatesThePaymentAndTheTaxCase() {
        var rows = rows(search("{}"));

        assertThat(rows.get(CASH_DISCOUNT).get("gross").decimalValue()).isEqualByComparingTo("1479.05");
        assertThat(rows.get(CASH_DISCOUNT).get("currency").asString()).isEqualTo("EUR");
        assertThat(rows.get(CASH_DISCOUNT).get("discountDate").asString())
                .isEqualTo(today.plusDays(3).toString());
        // The cash discount is near, though the due date is not.
        assertThat(rows.get(CASH_DISCOUNT).get("payment").asString()).isEqualTo("SOON");
        assertThat(rows.get(CASH_DISCOUNT).get("taxCase").asString()).isEqualTo("REGULAR");
        // How near, by the server's day, as it judges the payment.
        assertThat(rows.get(CASH_DISCOUNT).get("dueInDays").asInt()).isEqualTo(23);
        assertThat(rows.get(CASH_DISCOUNT).get("discountInDays").asInt()).isEqualTo(3);
        assertThat(rows.get(REVERSE_CHARGE).get("dueInDays").asInt()).isEqualTo(-10);
        assertThat(rows.get(WRONG_SUM).get("payment").asString()).isEqualTo("SOON");
        assertThat(rows.get(REVERSE_CHARGE).get("payment").asString()).isEqualTo("OVERDUE");
        assertThat(rows.get(REVERSE_CHARGE).get("taxCase").asString()).isEqualTo("REVERSE_CHARGE");
        // "$" could be several currencies: none read.
        assertThat(rows.get(DOLLARS).get("currency").isNull()).isTrue();
        assertThat(rows.get(DOLLARS).get("payment").asString()).isEqualTo("PAID");
        assertThat(rows.get(PAID).get("payment").asString()).isEqualTo("PAID");
        assertThat(rows.get(PAID).get("paymentMethod").asString()).isEqualTo("CARD");
        // A refund is waited for, never late.
        assertThat(rows.get(REFUND).get("gross").decimalValue()).isEqualByComparingTo("-76.16");
        assertThat(rows.get(REFUND).get("payment").asString()).isEqualTo("OPEN");
    }

    @Test
    void filtersByTheTaxCaseThePaymentAndTheCurrency() {
        assertThat(rows(search("{\"taxCase\": \"REVERSE_CHARGE\"}")).keySet()).containsExactly(REVERSE_CHARGE);
        assertThat(rows(search("{\"payment\": \"OVERDUE\"}")).keySet()).containsExactly(REVERSE_CHARGE);
        assertThat(rows(search("{\"payment\": \"SOON\"}")).keySet())
                .containsExactlyInAnyOrder(CASH_DISCOUNT, WRONG_SUM);
        assertThat(rows(search("{\"payment\": \"PAID\"}")).keySet()).containsExactlyInAnyOrder(PAID, DOLLARS);
        // Open as a filter: every one not paid.
        assertThat(rows(search("{\"payment\": \"OPEN\"}")).keySet())
                .doesNotContain(PAID, DOLLARS)
                .hasSize(4);
        assertThat(rows(search("{\"currency\": \"OTHER\"}")).keySet()).containsExactly(DOLLARS);
        assertThat(rows(search("{\"currency\": \"EUR\", \"payment\": \"SOON\", \"view\": \"ACTION_NEEDED\"}"))
                        .keySet())
                .containsExactly(WRONG_SUM);
    }

    @Test
    void countsEachOptionWithTheOtherFiltersAndSumsWhatIsFound() {
        var all = counts("{}");
        assertThat(all.get("all").asLong()).isEqualTo(6);
        assertThat(all.at("/payments/OPEN").asLong()).isEqualTo(4);
        assertThat(all.at("/payments/SOON").asLong()).isEqualTo(2);
        assertThat(all.at("/payments/OVERDUE").asLong()).isEqualTo(1);
        assertThat(all.at("/payments/PAID").asLong()).isEqualTo(2);
        assertThat(all.at("/currencies/OTHER").asLong()).isEqualTo(1);
        assertThat(all.at("/taxCases/REVERSE_CHARGE").asLong()).isEqualTo(1);
        // Gross, the refund taken off; one sum per currency, euro first.
        assertThat(all.at("/sums/0/currency").asString()).isEqualTo("EUR");
        assertThat(all.at("/sums/0/amount").decimalValue())
                .isEqualByComparingTo(sumOfGross(CASH_DISCOUNT, WRONG_SUM, REVERSE_CHARGE, PAID, REFUND));
        // A currency not read, summed apart.
        assertThat(all.at("/sums/1/currency").isNull()).isTrue();
        assertThat(all.at("/sums/1/amount").decimalValue()).isEqualByComparingTo("1152.00");

        // With a filter on the currency, the payments count within it; the currencies as if it were not set.
        var dollars = counts("{\"currency\": \"OTHER\"}");
        assertThat(dollars.get("all").asLong()).isEqualTo(1);
        assertThat(dollars.at("/payments/PAID").asLong()).isEqualTo(1);
        assertThat(dollars.at("/payments/SOON").asLong()).isZero();
        assertThat(dollars.at("/currencies/EUR").asLong()).isEqualTo(5);
        assertThat(dollars.get("sums").size()).isEqualTo(1);
    }

    // To be collected by direct debit: nobody pays it and it is not late, though it is not paid yet.
    @Test
    void anInvoiceCollectedByDirectDebitIsNeitherOpenNorPaid() {
        var updated = superuser
                .sql("update invoice_fields set value = 'COLLECTED' where invoice_id = ? and field = 'payment.paid'")
                .param(invoices.get(PAID))
                .update();
        assertThat(updated).isEqualTo(1);

        assertThat(rows(search("{}")).get(PAID).get("payment").asString()).isEqualTo("COLLECTED");
        assertThat(rows(search("{\"payment\": \"COLLECTED\"}")).keySet()).containsExactly(PAID);
        assertThat(rows(search("{\"payment\": \"OPEN\"}")).keySet()).doesNotContain(PAID);
        assertThat(rows(search("{\"payment\": \"PAID\"}")).keySet()).doesNotContain(PAID);
        var counts = counts("{}");
        assertThat(counts.at("/payments/COLLECTED").asLong()).isEqualTo(1);
        assertThat(counts.at("/payments/OPEN").asLong()).isEqualTo(4);
    }

    // No amount, no currency to be in: an invoice without a gross amount is in neither, euro included.
    @Test
    void anInvoiceWithoutAnAmountIsInNoCurrency() {
        superuser
                .sql("delete from invoice_fields where invoice_id = ? and field = 'amounts.gross'")
                .param(invoices.get(WRONG_SUM))
                .update();

        assertThat(rows(search("{\"currency\": \"EUR\"}")).keySet()).doesNotContain(WRONG_SUM);
        assertThat(counts("{}").at("/currencies/EUR").asLong()).isEqualTo(4);
    }

    private void date(String sample, String field, LocalDate day) {
        var updated = superuser
                .sql("update invoice_fields set value = ? where invoice_id = ? and field = ?")
                .params(day.toString(), invoices.get(sample), field)
                .update();
        assertThat(updated).as(sample + " " + field).isEqualTo(1);
    }

    private java.math.BigDecimal sumOfGross(String... samples) {
        return java.util.Arrays.stream(samples)
                .map(sample -> superuser
                        .sql("select value from invoice_fields where invoice_id = ? and field = 'amounts.gross'")
                        .param(invoices.get(sample))
                        .query(String.class)
                        .single())
                .map(java.math.BigDecimal::new)
                .reduce(java.math.BigDecimal.ZERO, java.math.BigDecimal::add);
    }

    private JsonNode search(String body) {
        return json.readTree(mvc.post()
                .uri("/api/organizations/current/invoices/search")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(viewer.accessToken())
                .exchange()
                .getResponse()
                .getContentAsByteArray());
    }

    private JsonNode counts(String body) {
        return json.readTree(mvc.post()
                .uri("/api/organizations/current/invoices/search/counts")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body)
                .with(viewer.accessToken())
                .exchange()
                .getResponse()
                .getContentAsByteArray());
    }

    // The rows by the sample their invoice came from.
    private Map<String, JsonNode> rows(JsonNode page) {
        var rows = new LinkedHashMap<String, JsonNode>();
        for (var row : page.get("invoices")) {
            invoices.forEach((sample, id) -> {
                if (id.toString().equals(row.get("id").asString())) {
                    rows.put(sample, row);
                }
            });
        }
        return rows;
    }
}
