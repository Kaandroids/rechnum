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
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * An invoice with its positions (ADR 0052): read by call C in a run of the worker from a sample document with the
 * recorded model, kept with the invoice, judged with its values, and kept when a person corrects another value.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class InvoicePositionsTest {

    private static final String CASH_DISCOUNT = "Kaiser_RE-2026-11-4820_Skonto.pdf";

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
        var organization = fixtures.organization();
        accountant = fixtures.member(organization, "ACCOUNTANT");
    }

    @Test
    void theInvoiceCarriesEachPositionAsPrintedAndAsData() throws IOException {
        var document = analysed(CASH_DISCOUNT);
        var invoice = detail(document);

        var description = value(invoice, "positions[0].description");
        assertThat(description.get("printed").asString()).isNotBlank();
        assertThat(description.get("confidence").asInt()).isBetween(1, 100);
        assertThat(description.get("place").isObject()).isTrue();
        var amount = value(invoice, "positions[0].amount");
        assertThat(amount.get("value").asString()).matches("-?\\d+\\.\\d{2}");
        // Their sum, which their check marks, comes with the invoice's computed values: here without a doubt, as the
        // sample's positions make its amounts.
        var sum = invoice.get("computed")
                .valueStream()
                .filter(computed -> computed.get("field").asString().equals("positionsSum"))
                .findFirst()
                .orElseThrow(() -> new AssertionError("No sum of the positions"));
        assertThat(sum.get("rule").asString()).isEqualTo("SUM_OF_POSITIONS");
        assertThat(sum.get("value").asString()).matches("\\d+\\.\\d{2}");
        assertThat(sum.get("doubts").isEmpty()).isTrue();
        // The run asked call C once, with its own prompt.
        assertThat(superuser.sql("""
                                select count(*) from analysis_model_calls c join analysis_runs r on r.id = c.run_id
                                where r.document_id = ? and c.step = 'positions' and c.prompt = 'call-c'""").param(document).query(Integer.class).single())
                .isEqualTo(1);
    }

    // Judged again with a person's correction of another value, the positions stay (ADR 0045).
    @Test
    void aCorrectionOfAnotherValueKeepsThePositions() throws IOException {
        var document = analysed(CASH_DISCOUNT);
        var before = value(detail(document), "positions[0].description")
                .get("printed")
                .asString();

        var id = superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", id)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"values\": {\"payment.reference\": \"RE-4820\"}}")
                        .with(accountant.accessToken()))
                .hasStatusOk();

        assertThat(value(detail(document), "positions[0].description")
                        .get("printed")
                        .asString())
                .isEqualTo(before);
    }

    // A person removes a line, and the positions no longer make the invoice's amounts: it needs action, as any doubt
    // does. They add it again, and the positions add up again (ADR 0052, #452).
    @Test
    void aPositionRemovedAndAddedAgainIsCheckedAgainstTheAmounts() throws IOException {
        var document = analysed(CASH_DISCOUNT);
        var invoice = detail(document);
        assertThat(invoice.get("status").asString()).isEqualTo("ANALYSED");
        var amount = value(invoice, "positions[0].amount").get("printed").asString();
        var rate = value(invoice, "positions[0].rate").get("printed").asString();
        var next = invoice.get("values")
                        .valueStream()
                        .map(value -> value.get("field").asString())
                        .filter(field -> field.startsWith("positions["))
                        .mapToInt(field -> Integer.parseInt(field.substring(10, field.indexOf(']'))))
                        .max()
                        .orElseThrow()
                + 1;
        var id = invoiceId(document);

        change(id, """
                {"values": {"positions[0].description": null, "positions[0].quantity": null, "positions[0].unit": null,
                  "positions[0].unitPrice": null, "positions[0].discount": null, "positions[0].amount": null,
                  "positions[0].rate": null}}""");

        var removed = detail(document);
        assertThat(removed.get("values")
                        .valueStream()
                        .map(value -> value.get("field").asString()))
                .noneMatch(field -> field.startsWith("positions[0]."));
        assertThat(sum(removed).get("doubts").valueStream().map(JsonNode::asString))
                .containsExactly("POSITIONS_DO_NOT_ADD_UP");
        assertThat(removed.get("status").asString()).isEqualTo("ACTION_NEEDED");

        change(id, """
                {"values": {"positions[%d].description": "Wieder da", "positions[%d].quantity": "1",
                  "positions[%d].unitPrice": "%s", "positions[%d].rate": "%s"}}""".formatted(next, next, next, amount, next, rate));

        var added = detail(document);
        assertThat(value(added, "positions[" + next + "].description")
                        .get("printed")
                        .asString())
                .isEqualTo("Wieder da");
        assertThat(sum(added).get("doubts").isEmpty()).isTrue();
        assertThat(added.get("status").asString()).isEqualTo("ANALYSED");
    }

    private void change(UUID invoiceId, String body) {
        assertThat(mvc.patch()
                        .uri("/api/organizations/current/invoices/{id}/values", invoiceId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body)
                        .with(accountant.accessToken()))
                .hasStatusOk();
    }

    private UUID invoiceId(UUID document) {
        return superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
    }

    private static JsonNode sum(JsonNode invoice) {
        return invoice.get("computed")
                .valueStream()
                .filter(computed -> computed.get("field").asString().equals("positionsSum"))
                .findFirst()
                .orElseThrow(() -> new AssertionError("No sum of the positions"));
    }

    private UUID analysed(String sample) throws IOException {
        var document = fixtures.upload(
                accountant, sample, new ClassPathResource("analysis/samples/" + sample).getContentAsByteArray());
        worker.work();
        // The accounts' doubts aside, as a person clears them: this is about the reading (ADR 0053).
        fixtures.accountsRight(document);
        return document;
    }

    private JsonNode detail(UUID document) {
        var id = superuser
                .sql("select id from invoices where document_id = ?")
                .param(document)
                .query(UUID.class)
                .single();
        return json.readTree(mvc.get()
                .uri("/api/organizations/current/invoices/{id}", id)
                .with(accountant.accessToken())
                .exchange()
                .getResponse()
                .getContentAsByteArray());
    }

    private static JsonNode value(JsonNode invoice, String field) {
        return invoice.get("values")
                .valueStream()
                .filter(value -> value.get("field").asString().equals(field))
                .findFirst()
                .orElseThrow(() -> new AssertionError("No value " + field));
    }
}
