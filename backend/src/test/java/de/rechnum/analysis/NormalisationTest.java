package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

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

    // "Leistungszeitraum 17.11.2026": the service was on that day (#402).
    @Test
    void oneDayUnderAPeriodsLabelIsAPeriodOfThatDay() {
        // The note gives way to the day that is printed.
        var normalised = normalise(Map.of(
                "identity.invoiceDate", "18.11.2026",
                "identity.servicePeriodStart", "17.11.2026",
                "identity.serviceDateNote", "Leistungsdatum entspricht Rechnungsdatum"));

        assertThat(normalised.at("/identity/servicePeriodEnd/value").asString()).isEqualTo("2026-11-17");
        assertThat(normalised.get("service").toString())
                .isEqualTo("{\"date\":null,\"from\":\"2026-11-17\",\"to\":\"2026-11-17\",\"rule\":\"PERIOD\"}");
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

    // The document says when the service was; it only could not be read. The note at the foot of the page, "unless
    // stated otherwise the service date is the invoice's date", must not put another month there.
    @Test
    void aPrintedServiceDateThatCannotBeReadIsNotReplacedByTheNote() {
        var unreadableDelivery = normalise(Map.of(
                "identity.invoiceDate", "01.12.2026",
                "identity.deliveryDate", "Mitte November",
                "identity.serviceDateNote", "Leistungsdatum entspricht Rechnungsdatum"));
        var unreadablePeriod = normalise(Map.of(
                "identity.invoiceDate", "01.12.2026",
                "identity.servicePeriodStart", "Anfang November",
                "identity.servicePeriodEnd", "30.11.2026",
                "identity.serviceDateNote", "Leistungsdatum entspricht Rechnungsdatum"));
        var backwards = normalise(Map.of(
                "identity.invoiceDate", "01.12.2026",
                "identity.servicePeriodStart", "30.11.2026",
                "identity.servicePeriodEnd", "01.11.2026",
                "identity.serviceDateNote", "Leistungsdatum entspricht Rechnungsdatum"));

        for (var normalised : List.of(unreadableDelivery, unreadablePeriod, backwards)) {
            assertThat(normalised.get("service").toString())
                    .isEqualTo("{\"date\":null,\"from\":null,\"to\":null,\"rule\":null}");
        }
    }

    // A second value that is printed and read still counts: only the note gives way.
    @Test
    void aPeriodThatReadsStandsWhenTheDeliveryDateBesideItCannotBeRead() {
        var normalised = normalise(Map.of(
                "identity.deliveryDate", "siehe Lieferschein",
                "identity.servicePeriodStart", "01.11.2026",
                "identity.servicePeriodEnd", "30.11.2026"));

        assertThat(normalised.at("/identity/deliveryDate/doubt").asString()).isEqualTo("NOT_A_DATE");
        assertThat(normalised.get("service").toString())
                .isEqualTo("{\"date\":null,\"from\":\"2026-11-01\",\"to\":\"2026-11-30\",\"rule\":\"PERIOD\"}");
    }

    // "15.12. - 14.01.2027": the first day lies before the last, in the year before.
    @Test
    void aPeriodOverTheTurnOfTheYearStartsInTheYearBefore() {
        var normalised = normalise(Map.of(
                "identity.servicePeriodStart", "15.12.",
                "identity.servicePeriodEnd", "14.01.2027"));

        assertThat(normalised.get("service").toString())
                .isEqualTo("{\"date\":null,\"from\":\"2026-12-15\",\"to\":\"2027-01-14\",\"rule\":\"PERIOD\"}");
    }

    @Test
    void aPeriodOfMonthsRunsFromTheFirstDayOfTheFirstToTheLastDayOfTheLast() {
        var normalised = normalise(Map.of(
                "identity.servicePeriodStart", "Oktober 2026",
                "identity.servicePeriodEnd", "Dezember 2026"));

        assertThat(normalised.get("service").toString())
                .isEqualTo("{\"date\":null,\"from\":\"2026-10-01\",\"to\":\"2026-12-31\",\"rule\":\"PERIOD\"}");
    }

    // "01.11. - 30.11.2026": the year is printed once, with the last day.
    @Test
    void aFirstDayPrintedWithoutItsYearTakesItFromTheLast() {
        var normalised = normalise(Map.of(
                "identity.servicePeriodStart", "01.11.",
                "identity.servicePeriodEnd", "30.11.2026"));

        assertThat(normalised.at("/identity/servicePeriodStart").toString())
                .isEqualTo("{\"value\":\"2026-11-01\",\"doubt\":null}");
        assertThat(normalised.at("/service/rule").asString()).isEqualTo("PERIOD");
    }

    @Test
    void aMonthAsTheLastDayOfAPeriodStandsForItsLastDay() {
        var normalised = normalise(Map.of("identity.servicePeriodEnd", "Februar 2028"));

        assertThat(normalised.at("/identity/servicePeriodEnd/value").asString()).isEqualTo("2028-02-29");
        // A last day alone is no period.
        assertThat(normalised.at("/service/rule").isNull()).isTrue();
    }

    // A misread 2206, a year before any document rechnum takes in: kept as read, and in doubt. By fixed years, so
    // the same document reads the same whenever it is analysed; whether a date fits the day the document arrived is
    // a check of its own.
    @Test
    void aDateInAYearNoDocumentCanBearIsInDoubt() {
        var normalised = normalise(Map.of(
                "identity.invoiceDate", "16.11.2206",
                "identity.deliveryDate", "16.11.0026",
                "identity.servicePeriodStart", "31.12.1989",
                "identity.servicePeriodEnd", "31.12.2099"));

        assertThat(normalised.at("/identity/invoiceDate").toString())
                .isEqualTo("{\"value\":\"2206-11-16\",\"doubt\":\"IMPLAUSIBLE_DATE\"}");
        assertThat(normalised.at("/identity/deliveryDate/doubt").asString()).isEqualTo("IMPLAUSIBLE_DATE");
        assertThat(normalised.at("/identity/servicePeriodStart/doubt").asString())
                .isEqualTo("IMPLAUSIBLE_DATE");
        assertThat(normalised.at("/identity/servicePeriodEnd/doubt").isNull()).isTrue();
        assertThat(normalised.at("/service/rule").isNull()).isTrue();
        assertThat(normalise(Map.of("identity.invoiceDate", "01.01.1990"))
                        .at("/identity/invoiceDate/doubt")
                        .isNull())
                .isTrue();
    }

    // Other countries build their tax numbers in other ways.
    @Test
    void onlyAGermanSendersTaxNumberIsHeldToTheGermanBuild() {
        var austrianByCountry = normalise(Map.of("sender.country", "Österreich", "sender.taxNumber", "12 345/6789"));
        var austrianByVatId = normalise(Map.of("sender.vatId", "ATU12345678", "sender.taxNumber", "12 345/6789"));
        var german = normalise(Map.of("sender.country", "Deutschland", "sender.taxNumber", "12 345/6789"));
        var unknown = normalise(Map.of("sender.taxNumber", "12 345/6789"));

        assertThat(austrianByCountry.at("/sender/taxNumber").toString())
                .isEqualTo("{\"value\":\"12 345/6789\",\"doubt\":null}");
        assertThat(austrianByVatId.at("/sender/taxNumber/doubt").isNull()).isTrue();
        assertThat(german.at("/sender/taxNumber/doubt").asString()).isEqualTo("NOT_A_TAX_NUMBER");
        assertThat(unknown.at("/sender/taxNumber/doubt").asString()).isEqualTo("NOT_A_TAX_NUMBER");
        // A VAT id that could not be read tells nothing of the sender's country.
        for (var unreadable : List.of("811111113", "USt-IdNr. DE811111113", "DE81111111")) {
            var normalised = normalise(Map.of("sender.vatId", unreadable, "sender.taxNumber", "12 345/6789"));
            assertThat(normalised.at("/sender/taxNumber/doubt").asString()).isEqualTo("NOT_A_TAX_NUMBER");
        }
        // One of a country outside the EU does.
        assertThat(normalise(Map.of("sender.vatId", "GB123456789", "sender.taxNumber", "12 345/6789"))
                        .at("/sender/taxNumber/doubt")
                        .isNull())
                .isTrue();
    }

    // The same input fails the same way: the run fails at once instead of trying three times.
    @Test
    void anInputThatIsNotBuiltAsCallAGivesItIsNotTriedAgain() {
        for (var malformed : List.of(
                "{}",
                "{\"identity\": \"x\", \"sender\": {}, \"recipient\": {}}",
                "{\"identity\": {\"invoiceDate\": {\"page\": 1}}, \"sender\": {}, \"recipient\": {}}",
                "{\"identity\": {\"invoiceDate\": {\"text\": {}}}, \"sender\": {}, \"recipient\": {}}",
                "{\"identity\": {\"invoiceDate\": {\"text\": [1]}}, \"sender\": {}, \"recipient\": {}}",
                "{\"identity\": {\"invoiceDate\": \"16.11.2026\"}, \"sender\": {}, \"recipient\": {}}",
                "{\"identity\": {}, \"sender\": {}, \"recipient\": []}")) {
            assertThatThrownBy(() -> Normalisation.normalise(json.readTree(malformed)))
                    .as(malformed)
                    .isInstanceOf(Normalisation.NotAsCallAGivesIt.class)
                    .isInstanceOf(NoUseTryingAgain.class);
        }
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
