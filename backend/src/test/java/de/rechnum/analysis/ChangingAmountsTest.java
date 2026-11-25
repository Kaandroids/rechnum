package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import de.rechnum.Superuser;
import de.rechnum.TestcontainersConfiguration;
import de.rechnum.document.DocumentFixtures;
import de.rechnum.document.DocumentFixtures.Member;
import java.io.IOException;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * A person changes call B's values (ADR 0045, 0050): through the API, on invoices a real run of the worker made from
 * the sample documents with the recorded model. What a rule computed and the tax case follow; the checks run again.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class ChangingAmountsTest {

    private static final String CASH_DISCOUNT = "Kaiser_RE-2026-11-4820_Skonto.pdf";
    private static final String WRONG_SUM = "Kaiser_RE-2026-11-4833_Rechenfehler.pdf";

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private Superuser superuser;

    @Autowired
    private AnalysisWorker worker;

    @Autowired
    private JsonMapper json;

    private DocumentFixtures fixtures;
    private Member accountant;

    @BeforeEach
    void organization() {
        fixtures = new DocumentFixtures(mvc, superuser);
        // Runs other tests left waiting are not this test's to work.
        superuser.sql("delete from analysis_queue").update();
        accountant = fixtures.member(fixtures.organization(), "ACCOUNTANT");
    }

    // The sample prints 1.546,97 € where net and tax make 1.479,05 €: corrected, the sum adds up again.
    @Test
    void aCorrectedSumIsCheckedAgainAndCountsAsCertain() throws IOException {
        var invoice = analysed(WRONG_SUM);

        assertThat(change(invoice, "{\"amounts.gross\": \"1.479,05 €\"}")).hasStatusOk();

        var changed = detail(invoice);
        var gross = value(changed, "amounts.gross");
        assertThat(gross.get("printed").asString()).isEqualTo("1.479,05 €");
        assertThat(gross.get("value").asString()).isEqualTo("1479.05");
        assertThat(gross.get("confidence").asInt()).isEqualTo(100);
        assertThat(gross.get("doubts").isEmpty()).isTrue();
        // Typed, so not looked for on the document.
        assertThat(gross.get("place").isNull()).isTrue();
        assertThat(changed.get("status").asString()).isEqualTo("ANALYSED");
    }

    @Test
    void whatARuleComputedFollowsTheValuesItComesFrom() throws IOException {
        var invoice = analysed(CASH_DISCOUNT);

        assertThat(change(invoice, "{\"payment.discountRate\": \"3 %\"}")).hasStatusOk();

        // 3 % of 1.479,05 €.
        assertThat(computed(detail(invoice), "payment.discountAmount")
                        .get("value")
                        .asString())
                .isEqualTo("44.37");
    }

    @Test
    void theTaxCaseFollowsTheNotesItRestsOn() throws IOException {
        var invoice = analysed(CASH_DISCOUNT);

        assertThat(change(invoice, "{\"taxNotes.reverseCharge\": \"Steuerschuldnerschaft des Leistungsempfängers\"}"))
                .hasStatusOk();

        var changed = detail(invoice);
        assertThat(changed.at("/taxCase/taxCase").asString()).isEqualTo("REVERSE_CHARGE");
        assertThat(changed.at("/taxCase/reasons/0/reason").asString()).isEqualTo("NOTE");
    }

    // Neither is a value a person types: they follow from those that are.
    @Test
    void whatARuleComputedAndTheTaxCaseAreNotChanged() throws IOException {
        var invoice = analysed(CASH_DISCOUNT);

        assertThat(change(invoice, "{\"payment.discountAmount\": \"10,00 €\"}")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(change(invoice, "{\"taxCase\": \"REGULAR\"}")).hasStatus(HttpStatus.BAD_REQUEST);
        // What the days of payment count from is not a value of its own either.
        assertThat(change(invoice, "{\"payment.daysFrom\": \"RECEIPT\"}")).hasStatus(HttpStatus.BAD_REQUEST);
    }

    @Test
    void aChoiceIsPickedAmongItsOptions() throws IOException {
        var invoice = analysed(CASH_DISCOUNT);

        assertThat(change(invoice, "{\"payment.method\": \"Bar\"}")).hasStatus(HttpStatus.BAD_REQUEST);
        assertThat(detail(invoice).get("changes").isEmpty()).isTrue();

        assertThat(change(invoice, "{\"payment.method\": \"CASH\"}")).hasStatusOk();
        var method = value(detail(invoice), "payment.method");
        assertThat(method.get("value").asString()).isEqualTo("CASH");
        assertThat(method.get("confidence").asInt()).isEqualTo(100);
        // Given again as it stands now: no change.
        assertThat(change(invoice, "{\"payment.method\": \"CASH\"}")).hasStatusOk();
        assertThat(detail(invoice).get("changes").size()).isEqualTo(1);
    }

    // Read from "Konto" as a transfer: given as the choice it stands for, it is no change.
    @Test
    void aChoiceGivenAsItStandsIsNoChange() throws IOException {
        var invoice = analysed(WRONG_SUM);
        assertThat(value(detail(invoice), "payment.method").get("printed").asString())
                .isEqualTo("Konto");

        assertThat(change(invoice, "{\"payment.method\": \"TRANSFER\"}")).hasStatusOk();

        assertThat(detail(invoice).get("changes").isEmpty()).isTrue();
    }

    // A second rate the reading did not have, as on a bill of food and drinks call B read one rate of.
    @Test
    void aRateTheReadingDidNotHaveIsAdded() throws IOException {
        var invoice = analysed(CASH_DISCOUNT);

        assertThat(change(
                        invoice,
                        "{\"amounts.rates[1].rate\": \"7 %\", \"amounts.rates[1].net\": \"100,00 €\","
                                + " \"amounts.rates[1].tax\": \"7,00 €\"}"))
                .hasStatusOk();

        var changed = detail(invoice);
        assertThat(value(changed, "amounts.rates[1].net").get("value").asString())
                .isEqualTo("100.00");
        assertThat(value(changed, "amounts.rates[0].net").get("value").asString())
                .isEqualTo("1242.90");
        // Beyond the three rates German VAT knows: not a value an invoice has.
        assertThat(change(invoice, "{\"amounts.rates[3].rate\": \"5 %\"}")).hasStatus(HttpStatus.BAD_REQUEST);
    }

    // Typed as rechnum notes it, to confirm a doubtful amount: a change, which makes it certain. Only a choice is given
    // as its value.
    @Test
    void anAmountTypedAsItsValueIsAChange() throws IOException {
        var invoice = analysed(WRONG_SUM);

        assertThat(change(invoice, "{\"amounts.gross\": \"1546.97\"}")).hasStatusOk();

        var changed = detail(invoice);
        assertThat(changed.get("changes").size()).isEqualTo(1);
        assertThat(value(changed, "amounts.gross").get("confidence").asInt()).isEqualTo(100);
    }

    // Picked as not printed, it is not on the document, as when the person clears it: not a text of that name.
    @Test
    void aChoicePickedAsNotPrintedIsNotOnTheDocument() throws IOException {
        var invoice = analysed(WRONG_SUM);

        assertThat(change(invoice, "{\"payment.method\": \"NOT_PRINTED\"}")).hasStatusOk();

        assertThat(detail(invoice)
                        .get("values")
                        .valueStream()
                        .map(value -> value.get("field").asString()))
                .doesNotContain("payment.method");
    }

    // A rate given third, with none second: the empty second is no rate, and the rates are still added up.
    @Test
    void anEmptyRateDoesNotStopTheRatesBeingAddedUp() throws IOException {
        var invoice = analysed(CASH_DISCOUNT);

        assertThat(change(
                        invoice,
                        "{\"amounts.rates[2].rate\": \"7 %\", \"amounts.rates[2].net\": \"100,00 €\","
                                + " \"amounts.rates[2].tax\": \"7,00 €\"}"))
                .hasStatusOk();

        var changed = detail(invoice);
        assertThat(value(changed, "amounts.net").get("doubts").valueStream().map(JsonNode::asString))
                .contains("RATES_DO_NOT_ADD_UP");
        assertThat(changed.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    private UUID analysed(String sample) throws IOException {
        var document = fixtures.upload(
                accountant, sample, new ClassPathResource("analysis/samples/" + sample).getContentAsByteArray());
        worker.work();
        return superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
    }

    private MvcTestResult change(UUID invoice, String values) {
        return mvc.patch()
                .uri("/api/organizations/current/invoices/{id}/values", invoice)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"values\": " + values + "}")
                .with(accountant.accessToken())
                .exchange();
    }

    private JsonNode detail(UUID invoice) {
        return json.readTree(mvc.get()
                .uri("/api/organizations/current/invoices/{id}", invoice)
                .with(accountant.accessToken())
                .exchange()
                .getResponse()
                .getContentAsByteArray());
    }

    private static JsonNode value(JsonNode invoice, String field) {
        return find(invoice.get("values"), field);
    }

    private static JsonNode computed(JsonNode invoice, String field) {
        return find(invoice.get("computed"), field);
    }

    private static JsonNode find(JsonNode list, String field) {
        return list.valueStream()
                .filter(value -> value.get("field").asString().equals(field))
                .findFirst()
                .orElseThrow(() -> new AssertionError("No value " + field));
    }
}
