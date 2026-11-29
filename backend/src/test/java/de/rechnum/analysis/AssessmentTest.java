package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.analysis.Assessment.Thresholds;
import de.rechnum.analysis.Normalisation.NotAsCallAGivesIt;
import de.rechnum.invoice.Invoices.ValueDoubt;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

class AssessmentTest {

    private static final LocalDate ARRIVED = LocalDate.of(2026, 11, 18);

    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void anInvoiceWhoseValuesAllHoldIsAnalysed() {
        var assessed = assess(read(
                100,
                Map.of(
                        "identity.invoiceNumber", new Value("RE-2026-11-4711", 96),
                        "identity.invoiceDate", new Value("16.11.2026", 90),
                        "sender.name", new Value("Kaiser Bürobedarf GmbH", 99))));

        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
        // (100 + 100 + 96 + 90 + 99) / 5.
        assertThat(assessed.get("average").asInt()).isEqualTo(97);
        assertThat(assessed.at("/identity/invoiceNumber").toString()).isEqualTo("{\"confidence\":96,\"doubts\":[]}");
        assertThat(assessed.at("/document/kind").toString()).isEqualTo("{\"confidence\":100,\"doubts\":[]}");
        assertThat(assessed.get("thresholds").toString()).isEqualTo("{\"average\":85,\"minimum\":70}");
        assertThat(assessed.get("arrivedOn").asString()).isEqualTo("2026-11-18");
    }

    // Every doubtful value is to reach a person: an order number counts as the invoice number does.
    @Test
    void anyValueBelowTheMinimumAsksForAction() {
        var assessed = assess(read(
                100,
                Map.of(
                        "identity.invoiceNumber", new Value("RE-2026-11-4711", 100),
                        "identity.orderNumber", new Value("B-77", 69))));

        assertThat(assessed.at("/identity/orderNumber/doubts").toString()).isEqualTo("[\"LOW_CONFIDENCE\"]");
        assertThat(assessed.at("/identity/invoiceNumber/doubts").isEmpty()).isTrue();
        assertThat(assessed.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    @Test
    void aValueAtTheMinimumHolds() {
        var assessed = assess(read(100, Map.of("identity.orderNumber", new Value("B-77", 70))));

        assertThat(assessed.at("/identity/orderNumber/doubts").isEmpty()).isTrue();
        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
    }

    // No single value is doubtful, and still the model was unsure of the invoice as a whole.
    @Test
    void anAverageBelowItsThresholdAsksForActionThoughEveryValueHolds() {
        var assessed = assess(read(
                84,
                Map.of(
                        "identity.invoiceNumber", new Value("RE-2026-11-4711", 85),
                        "sender.name", new Value("Kaiser Bürobedarf GmbH", 85))));

        assertThat(assessed.get("average").asInt()).isEqualTo(84);
        assertThat(assessed.findValues("doubts")).allMatch(JsonNode::isEmpty);
        assertThat(assessed.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    // A doubtful one means the gate may have decided wrongly.
    @Test
    void whatTheGateDecidedByCountsAsValues() {
        var assessed = assess(read(60, Map.of("identity.invoiceNumber", new Value("RE-2026-11-4711", 100))));

        assertThat(assessed.at("/document/kind/doubts").toString()).isEqualTo("[\"LOW_CONFIDENCE\"]");
        assertThat(assessed.at("/document/severalDocuments/doubts").toString()).isEqualTo("[\"LOW_CONFIDENCE\"]");
        assertThat(assessed.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    // A person continued the invoice despite its doubts (ADR 0061): those they confirmed no longer hold it, nor its
    // average, which the same confidences make; one they did not confirm still does.
    @Test
    void confirmedDoubtsCountAsNoneAndOthersStill() {
        var read = read(
                100,
                Map.of(
                        "identity.invoiceNumber", new Value("RE-2026-11-4711", 40),
                        "sender.name", new Value("Kaiser Bürobedarf GmbH", 50)));
        var number = new ValueDoubt("identity.invoiceNumber", "LOW_CONFIDENCE", "RE-2026-11-4711");
        var name = new ValueDoubt("sender.name", "LOW_CONFIDENCE", "Kaiser Bürobedarf GmbH");

        var both = assess(read, places(read), Thresholds.DEFAULT, ARRIVED, Set.of(number, name));
        var one = assess(read, places(read), Thresholds.DEFAULT, ARRIVED, Set.of(number));

        // Every doubt found, with the value it is about: what a person confirms.
        assertThat(Assessment.found(assess(read, places(read), Thresholds.DEFAULT, ARRIVED)))
                .containsExactlyInAnyOrder(number, name);
        assertThat(both.get("average").asInt()).isLessThan(Thresholds.DEFAULT.average());
        assertThat(both.get("status").asString()).isEqualTo("ANALYSED");
        // The doubts stay on the values, and the output names what it was judged by.
        assertThat(both.at("/identity/invoiceNumber/doubts").toString()).isEqualTo("[\"LOW_CONFIDENCE\"]");
        assertThat(both.get("confirmed").toString())
                .isEqualTo("[{\"field\":\"identity.invoiceNumber\",\"doubt\":\"LOW_CONFIDENCE\","
                        + "\"value\":\"RE-2026-11-4711\"},"
                        + "{\"field\":\"sender.name\",\"doubt\":\"LOW_CONFIDENCE\","
                        + "\"value\":\"Kaiser Bürobedarf GmbH\"}]");
        assertThat(one.get("status").asString()).isEqualTo("ACTION_NEEDED");
        // Of another field, a confirmation covers nothing.
        assertThat(assess(
                                read,
                                places(read),
                                Thresholds.DEFAULT,
                                ARRIVED,
                                Set.of(number, new ValueDoubt("sender.vatId", "LOW_CONFIDENCE", null)))
                        .get("status")
                        .asString())
                .isEqualTo("ACTION_NEEDED");
    }

    // A confirmation covers the value the person saw (ADR 0061): the same doubt of another value, as a correction to
    // another wrong one or a new reading brings, is not what they compared with the document.
    @Test
    void aConfirmationOfAnotherValueCoversNothing() {
        var read = read(100, Map.of("identity.invoiceNumber", new Value("RE-2026-11-4711", 40)));

        var assessed = assess(
                read,
                places(read),
                Thresholds.DEFAULT,
                ARRIVED,
                Set.of(new ValueDoubt("identity.invoiceNumber", "LOW_CONFIDENCE", "RE-2026-11-4712")));

        assertThat(assessed.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    @Test
    void anOrganizationsOwnThresholdsDecide() {
        var read = read(100, Map.of("identity.invoiceNumber", new Value("RE-2026-11-4711", 80)));

        var strict = assess(read, places(read), new Thresholds(95, 90), ARRIVED);
        var lenient = assess(read, places(read), new Thresholds(50, 50), ARRIVED);

        assertThat(strict.at("/identity/invoiceNumber/doubts").toString()).isEqualTo("[\"LOW_CONFIDENCE\"]");
        assertThat(strict.get("thresholds").toString()).isEqualTo("{\"average\":95,\"minimum\":90}");
        assertThat(lenient.get("status").asString()).isEqualTo("ANALYSED");
    }

    // The model's confidence never decides alone: a value it is sure of and that stands nowhere is made up or misread.
    @Test
    void aValueThatIsNotOnTheDocumentIsDoubtfulHoweverSureTheModelIs() {
        var read = read(100, Map.of("identity.invoiceNumber", new Value("RE-2026-11-4117", 100)));
        var places = places(read);
        ((ObjectNode) places.at("/identity/invoiceNumber")).put("status", "NOT_FOUND");

        var assessed = assess(read, places, Thresholds.DEFAULT, ARRIVED);

        assertThat(assessed.at("/identity/invoiceNumber/doubts").toString()).isEqualTo("[\"NOT_ON_THE_DOCUMENT\"]");
        assertThat(assessed.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    // Until scans are read (#353), nothing shows that their values are printed.
    @Test
    void aValueOnAPageWithoutTextIsDoubtful() {
        var read = read(100, Map.of("sender.name", new Value("Kaiser Bürobedarf GmbH", 100)));
        var places = places(read);
        ((ObjectNode) places.at("/sender/name")).put("status", "NO_TEXT");

        var assessed = assess(read, places, Thresholds.DEFAULT, ARRIVED);

        assertThat(assessed.at("/sender/name/doubts").toString()).isEqualTo("[\"PAGE_WITHOUT_TEXT\"]");
        assertThat(assessed.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    @Test
    void aValueThatCannotBeReadAsWhatItShouldBeIsDoubtfulWithTheReason() {
        var assessed = assess(read(
                100,
                Map.of(
                        "identity.deliveryDate", new Value("Mitte November", 100),
                        "sender.vatId", new Value("DE811111114", 60))));

        assertThat(assessed.at("/identity/deliveryDate/doubts").toString()).isEqualTo("[\"NOT_A_DATE\"]");
        // Each reason is named.
        assertThat(assessed.at("/sender/vatId/doubts").toString())
                .isEqualTo("[\"LOW_CONFIDENCE\",\"VAT_ID_CHECK_DIGIT\"]");
        assertThat(assessed.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    @Test
    void anInvoiceDatedAfterTheDocumentArrivedIsDoubtful() {
        var assessed = assess(read(100, Map.of("identity.invoiceDate", new Value("19.11.2026", 100))));

        assertThat(assessed.at("/identity/invoiceDate/doubts").toString())
                .isEqualTo("[\"AFTER_THE_DOCUMENT_ARRIVED\"]");
        assertThat(assessed.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    // An invoice sent by email arrives on the day it was written; one in advance names a delivery still to come.
    @Test
    void anInvoiceDatedOnTheDayOfArrivalAndADeliveryAheadHold() {
        var assessed = assess(read(
                100,
                Map.of(
                        "identity.invoiceDate", new Value("18.11.2026", 100),
                        "identity.deliveryDate", new Value("02.12.2026", 100))));

        assertThat(assessed.findValues("doubts")).allMatch(JsonNode::isEmpty);
        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
    }

    // Whether an invoice lacks something it has to say is a check of its content, not of what was read.
    @Test
    void aValueThatIsNotPrintedIsNotJudgedAndLeavesTheAverageAlone() {
        var assessed = assess(read(100, Map.of("identity.invoiceNumber", new Value("RE-2026-11-4711", 90))));

        assertThat(assessed.at("/identity/invoiceDate").isNull()).isTrue();
        assertThat(assessed.at("/recipient/name").isNull()).isTrue();
        // (100 + 100 + 90) / 3, rounded down.
        assertThat(assessed.get("average").asInt()).isEqualTo(96);
        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
    }

    // Call A reports a period printed as one text as its start alone; the end is read from it by the normalisation.
    @Test
    void aDoubtAboutAPeriodsEndReadFromItsStartIsADoubtAboutTheStart() {
        var assessed =
                assess(read(100, Map.of("identity.servicePeriodStart", new Value("30.11.2026 - 01.11.2026", 100))));

        assertThat(assessed.at("/identity/servicePeriodStart/doubts").toString())
                .isEqualTo("[\"PERIOD_ENDS_BEFORE_IT_STARTS\"]");
        assertThat(assessed.at("/identity/servicePeriodEnd").isNull()).isTrue();
        assertThat(assessed.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    // Printed on its own, the end carries its own doubt, once.
    @Test
    void aDoubtAboutAPrintedEndStaysWithTheEnd() {
        var assessed = assess(read(
                100,
                Map.of(
                        "identity.servicePeriodStart", new Value("30.11.2026", 100),
                        "identity.servicePeriodEnd", new Value("01.11.2026", 100))));

        assertThat(assessed.at("/identity/servicePeriodStart/doubts").isEmpty()).isTrue();
        assertThat(assessed.at("/identity/servicePeriodEnd/doubts").toString())
                .isEqualTo("[\"PERIOD_ENDS_BEFORE_IT_STARTS\"]");
    }

    // The schema's bounds are not checked by anything else, and one such value would hide several doubtful ones.
    @ParameterizedTest
    @ValueSource(ints = {-1, 101, 950})
    void aConfidenceOutsideOfPercentIsNotAsCallAGivesIt(int confidence) {
        var read = read(
                100,
                Map.of(
                        "identity.invoiceNumber", new Value("RE-2026-11-4711", confidence),
                        "sender.name", new Value("Kaiser Bürobedarf GmbH", 71)));

        assertThatThrownBy(() -> assess(read))
                .isInstanceOf(NotAsCallAGivesIt.class)
                .hasMessageContaining("identity.invoiceNumber has no confidence between 0 and 100");
    }

    // The same outputs would give the same again: the run fails at once instead of being tried three times.
    @Test
    void aPrintedValueWithoutAPlaceFailsInAWayNotWorthTryingAgain() {
        var read = read(100, Map.of("identity.invoiceNumber", new Value("RE-2026-11-4711", 100)));
        var places = places(read);
        ((ObjectNode) places.get("identity")).putNull("invoiceNumber");

        assertThatThrownBy(() -> assess(read, places, Thresholds.DEFAULT, ARRIVED))
                .isInstanceOf(NoUseTryingAgain.class)
                .hasMessageContaining("identity.invoiceNumber");
    }

    @Test
    void theDayOfArrivalIsTheDayInGermany() {
        // Half past midnight in Germany, in winter and in summer.
        assertThat(Assessment.dayInGermany(Instant.parse("2026-11-17T23:30:00Z")))
                .isEqualTo(LocalDate.of(2026, 11, 18));
        assertThat(Assessment.dayInGermany(Instant.parse("2026-07-17T22:30:00Z")))
                .isEqualTo(LocalDate.of(2026, 7, 18));
        assertThat(Assessment.dayInGermany(Instant.parse("2026-11-17T22:30:00Z")))
                .isEqualTo(LocalDate.of(2026, 11, 17));
    }

    @Test
    void anAnswerWithoutAConfidenceIsNotAsCallAGivesIt() {
        var read = read(100, Map.of("identity.invoiceNumber", new Value("RE-2026-11-4711", 90)));
        ((ObjectNode) read.at("/identity/invoiceNumber")).remove("confidence");

        assertThatThrownBy(() -> assess(read, places(read), Thresholds.DEFAULT, ARRIVED))
                .isInstanceOf(NotAsCallAGivesIt.class)
                .hasMessageContaining("identity.invoiceNumber has no confidence");
    }

    @Test
    void theGatesValuesNeedAConfidenceToo() {
        var read = read(100, Map.of());
        ((ObjectNode) read.at("/document/severalDocuments")).remove("confidence");

        assertThatThrownBy(() -> assess(read))
                .isInstanceOf(NotAsCallAGivesIt.class)
                .hasMessageContaining("document.severalDocuments");
    }

    private JsonNode assess(ObjectNode read) {
        return assess(read, places(read), Thresholds.DEFAULT, ARRIVED);
    }

    // Normalised by the step itself, as in a run.
    private JsonNode assess(ObjectNode read, JsonNode places, Thresholds thresholds, LocalDate arrivedOn) {
        return assess(read, places, thresholds, arrivedOn, Set.of());
    }

    private JsonNode assess(
            ObjectNode read, JsonNode places, Thresholds thresholds, LocalDate arrivedOn, Set<ValueDoubt> confirmed) {
        return json.valueToTree(Assessment.assess(
                read, json.valueToTree(Normalisation.normalise(read)), places, null, thresholds, arrivedOn, confirmed));
    }

    /** Every printed value found, as on a document that carries text and holds them all. */
    private ObjectNode places(ObjectNode read) {
        var places = json.createObjectNode();
        for (var group : List.of("identity", "sender", "recipient")) {
            var fields = places.putObject(group);
            for (var field : read.get(group).propertyNames()) {
                if (read.get(group).get(field).isNull()) {
                    fields.putNull(field);
                } else {
                    fields.putObject(field).put("status", "FOUND").put("page", 1);
                }
            }
        }
        return places;
    }

    /** @param gateConfidence the model's confidence in the kind and in the file holding one document */
    private ObjectNode read(int gateConfidence, Map<String, Value> printed) {
        var read = json.createObjectNode();
        var document = read.putObject("document");
        document.putObject("kind").put("value", "RECHNUNG").put("confidence", gateConfidence);
        document.putObject("severalDocuments").put("value", false).put("confidence", gateConfidence);
        var groups = Map.of(
                "identity",
                        List.of(
                                "invoiceNumber",
                                "invoiceDate",
                                "deliveryDate",
                                "servicePeriodStart",
                                "servicePeriodEnd",
                                "orderNumber"),
                "sender", List.of("name", "vatId"),
                "recipient", List.of("name"));
        groups.forEach((group, fields) -> {
            var node = read.putObject(group);
            for (var field : fields) {
                var value = printed.get(group + "." + field);
                if (value == null) {
                    node.putNull(field);
                } else {
                    node.putObject(field)
                            .put("text", value.text())
                            .put("page", 1)
                            .putNull("label")
                            .put("confidence", value.confidence());
                }
            }
        });
        assertThat(printed.keySet())
                .allMatch(key -> read.at("/" + key.replace('.', '/')).isObject());
        return read;
    }

    private record Value(String text, int confidence) {}
}
