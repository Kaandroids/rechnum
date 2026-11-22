package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

class NormalisationTest {

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void readsEachPrintedValueAsWhatItIs() {
        var normalised = normalise(Map.of(
                "identity.invoiceNumber", " RE-2026-11-4711 ",
                "identity.invoiceDate", "16. November 2026",
                "sender.name", "Kaiser  Bürobedarf GmbH",
                "sender.street", "Spitalerstr. 12",
                "sender.postcode", "D-20095",
                "sender.country", "Deutschland",
                "sender.vatId", "DE 811 111 113",
                "sender.taxNumber", "37/123/45678",
                "recipient.vatId", "ATU12345678"));

        assertThat(normalised.at("/identity/invoiceNumber/value").asString()).isEqualTo("RE-2026-11-4711");
        assertThat(normalised.at("/identity/invoiceDate/value").asString()).isEqualTo("2026-11-16");
        assertThat(normalised.at("/sender/name/value").asString()).isEqualTo("Kaiser Bürobedarf GmbH");
        assertThat(normalised.at("/sender/street/value").asString()).isEqualTo("spitalerstraße 12");
        assertThat(normalised.at("/sender/postcode/value").asString()).isEqualTo("20095");
        assertThat(normalised.at("/sender/country/value").asString()).isEqualTo("DE");
        assertThat(normalised.at("/sender/vatId/value").asString()).isEqualTo("DE811111113");
        assertThat(normalised.at("/sender/taxNumber/value").asString()).isEqualTo("3712345678");
        assertThat(normalised.at("/recipient/vatId/value").asString()).isEqualTo("ATU12345678");
        assertThat(normalised.findValues("doubt")).allMatch(JsonNode::isNull);
    }

    // Nothing is made up for a value that is not printed.
    @Test
    void aFieldThatIsNotPrintedStaysEmpty() {
        var normalised = normalise(Map.of("identity.invoiceNumber", "4711"));

        assertThat(normalised.at("/identity/invoiceDate").isNull()).isTrue();
        assertThat(normalised.at("/sender/country").isNull()).isTrue();
        assertThat(normalised.at("/recipient/name").isNull()).isTrue();
        assertThat(normalised.get("identity").propertyNames())
                .contains("invoiceNumber", "invoiceDate", "customerNumber");
        assertThat(normalised.get("service").toString())
                .isEqualTo("{\"date\":null,\"from\":null,\"to\":null,\"rule\":null}");
    }

    @Test
    void aValueThatCannotBeReadIsInDoubtWithItsReason() {
        var normalised = normalise(Map.of(
                "identity.invoiceDate", "31.02.2026",
                "identity.deliveryDate", "Mitte November",
                "sender.vatId", "DE811111114",
                "sender.taxNumber", "12/34",
                "sender.country", "Musterland"));

        assertThat(normalised.at("/identity/invoiceDate").toString())
                .isEqualTo("{\"value\":null,\"doubt\":\"NOT_A_DATE\"}");
        assertThat(normalised.at("/identity/deliveryDate/doubt").asString()).isEqualTo("NOT_A_DATE");
        assertThat(normalised.at("/sender/vatId").toString())
                .isEqualTo("{\"value\":\"DE811111114\",\"doubt\":\"VAT_ID_CHECK_DIGIT\"}");
        assertThat(normalised.at("/sender/taxNumber/doubt").asString()).isEqualTo("NOT_A_TAX_NUMBER");
        assertThat(normalised.at("/sender/country").toString())
                .isEqualTo("{\"value\":null,\"doubt\":\"UNKNOWN_COUNTRY\"}");
        // A date in doubt names no day of the service.
        assertThat(normalised.at("/service/rule").isNull()).isTrue();
    }

    @Test
    void theServiceDateIsTheDeliveryDateWhereOneIsPrinted() {
        var normalised = normalise(Map.of(
                "identity.invoiceDate", "16.11.2026",
                "identity.deliveryDate", "13.11.2026",
                "identity.serviceDateNote", "Leistungsdatum entspricht Rechnungsdatum"));

        assertThat(normalised.get("service").toString())
                .isEqualTo("{\"date\":\"2026-11-13\",\"from\":null,\"to\":null,\"rule\":\"DELIVERY_DATE\"}");
    }

    @Test
    void aPeriodIsTheTimeOfTheServiceWhereNoSingleDayIsPrinted() {
        var normalised = normalise(Map.of(
                "identity.invoiceDate", "01.12.2026",
                "identity.servicePeriodStart", "01.11.2026",
                "identity.servicePeriodEnd", "30.11.2026"));

        assertThat(normalised.get("service").toString())
                .isEqualTo("{\"date\":null,\"from\":\"2026-11-01\",\"to\":\"2026-11-30\",\"rule\":\"PERIOD\"}");
    }

    // The document itself says so; the model only reports the sentence, and this rule draws the conclusion.
    @Test
    void theNoteThatTheServiceDateIsTheInvoiceDateSetsIt() {
        var normalised = normalise(Map.of(
                "identity.invoiceDate", "16.11.2026",
                "identity.serviceDateNote", "Leistungsdatum entspricht Rechnungsdatum"));

        assertThat(normalised.get("service").toString())
                .isEqualTo("{\"date\":\"2026-11-16\",\"from\":null,\"to\":null,\"rule\":\"NOTE_SAYS_INVOICE_DATE\"}");
        assertThat(normalised.at("/identity/serviceDateNote/value").asString())
                .isEqualTo("Leistungsdatum entspricht Rechnungsdatum");
    }

    // Without the note nothing says when the service was: the invoice's date is not taken for it.
    @Test
    void withoutADateAPeriodOrTheNoteNoServiceDateIsSet() {
        var normalised = normalise(Map.of("identity.invoiceDate", "16.11.2026"));

        assertThat(normalised.at("/service/date").isNull()).isTrue();
        assertThat(normalised.at("/service/rule").isNull()).isTrue();
    }

    @Test
    void aMonthStandsForItsFirstToItsLastDay() {
        var normalised = normalise(Map.of("identity.servicePeriodStart", "Februar 2028"));

        assertThat(normalised.at("/identity/servicePeriodStart/value").asString())
                .isEqualTo("2028-02-01");
        assertThat(normalised.at("/identity/servicePeriodEnd/value").asString()).isEqualTo("2028-02-29");
        assertThat(normalised.at("/service/rule").asString()).isEqualTo("PERIOD");
    }

    @Test
    void aPeriodPrintedInOneFieldIsReadAsItsTwoDays() {
        var normalised = normalise(Map.of("identity.servicePeriodStart", "01.11.2026 - 30.11.2026"));

        assertThat(normalised.at("/identity/servicePeriodStart/value").asString())
                .isEqualTo("2026-11-01");
        assertThat(normalised.at("/identity/servicePeriodEnd/value").asString()).isEqualTo("2026-11-30");
    }

    @Test
    void aPeriodThatEndsBeforeItStartsIsInDoubt() {
        var normalised = normalise(Map.of(
                "identity.servicePeriodStart", "30.11.2026",
                "identity.servicePeriodEnd", "01.11.2026"));

        assertThat(normalised.at("/identity/servicePeriodEnd").toString())
                .isEqualTo("{\"value\":\"2026-11-01\",\"doubt\":\"PERIOD_ENDS_BEFORE_IT_STARTS\"}");
        assertThat(normalised.at("/service/rule").isNull()).isTrue();
    }

    @Test
    void aPeriodWithADayThatCannotBeReadIsInDoubtThere() {
        var normalised = normalise(Map.of(
                "identity.servicePeriodStart", "Anfang November",
                "identity.servicePeriodEnd", "31.11.2026"));

        assertThat(normalised.at("/identity/servicePeriodStart/doubt").asString())
                .isEqualTo("NOT_A_DATE");
        assertThat(normalised.at("/identity/servicePeriodEnd/doubt").asString()).isEqualTo("NOT_A_DATE");
    }

    // The sample documents are clean: whatever is in doubt there is a fault of a rule here, not of the document.
    @Test
    void nothingInTheSampleDocumentsAnswersIsInDoubt() throws IOException {
        try (Stream<Path> recordings = Files.list(Path.of("src/main/resources/analysis/recorded/call-a-v1"))) {
            var answers = recordings.toList();
            assertThat(answers).isNotEmpty();
            for (var answer : answers) {
                var normalised = json.valueToTree(Normalisation.normalise(json.readTree(Files.readString(answer))));
                assertThat(normalised.findValues("doubt"))
                        .as("doubts in %s", answer.getFileName())
                        .allMatch(JsonNode::isNull);
            }
        }
    }

    /** What call A would give for the printed texts, given as {@code group.field}; every other field is not printed. */
    private JsonNode normalise(Map<String, String> printed) {
        var read = json.createObjectNode();
        var groups = Map.of(
                "identity",
                        List.of(
                                "invoiceNumber",
                                "invoiceDate",
                                "deliveryDate",
                                "servicePeriodStart",
                                "servicePeriodEnd",
                                "serviceDateNote",
                                "correctedInvoiceNumber",
                                "orderNumber",
                                "customerNumber"),
                "sender", List.of("name", "street", "postcode", "city", "country", "vatId", "taxNumber"),
                "recipient", List.of("name", "street", "postcode", "city", "country", "vatId"));
        groups.forEach((group, fields) -> {
            ObjectNode node = read.putObject(group);
            for (var field : fields) {
                var text = printed.get(group + "." + field);
                if (text == null) {
                    node.putNull(field);
                } else {
                    node.putObject(field)
                            .put("text", text)
                            .put("page", 1)
                            .putNull("label")
                            .put("confidence", 100);
                }
            }
        });
        assertThat(printed.keySet())
                .allMatch(key -> read.at("/" + key.replace('.', '/')).isObject());
        return json.valueToTree(Normalisation.normalise(read));
    }
}
