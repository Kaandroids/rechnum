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
        var assessed = assess(invoice(
                100,
                Map.of(
                        "identity.invoiceNumber", new Value("RE-2026-11-4711", 96),
                        "identity.invoiceDate", new Value("16.11.2026", 90),
                        "sender.name", new Value("Kaiser Bürobedarf GmbH", 99))));

        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
        assertThat(missing(assessed)).isEmpty();
        // (10 × 100 + 96 + 90 + 99) / 13, rounded down.
        assertThat(assessed.get("average").asInt()).isEqualTo(98);
        assertThat(assessed.at("/identity/invoiceNumber").toString()).isEqualTo("{\"confidence\":96,\"doubts\":[]}");
        assertThat(assessed.at("/document/kind").toString()).isEqualTo("{\"confidence\":100,\"doubts\":[]}");
        assertThat(assessed.get("thresholds").toString()).isEqualTo("{\"average\":85,\"minimum\":70}");
        assertThat(assessed.get("arrivedOn").asString()).isEqualTo("2026-11-18");
    }

    // The thresholds only mark (ADR 0062): a value below the minimum is information, and stops nothing.
    @Test
    void aValueBelowTheMinimumIsMarkedAndStopsNothing() {
        var assessed = assess(invoice(
                100,
                Map.of(
                        "identity.invoiceNumber", new Value("RE-2026-11-4711", 100),
                        "identity.orderNumber", new Value("B-77", 69))));

        assertThat(assessed.at("/identity/orderNumber/doubts").toString()).isEqualTo("[\"LOW_CONFIDENCE\"]");
        assertThat(assessed.at("/identity/invoiceNumber/doubts").isEmpty()).isTrue();
        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
        assertThat(Assessment.open(Assessment.found(assessed), Set.of())).isEmpty();
    }

    @Test
    void aValueAtTheMinimumHolds() {
        var assessed = assess(invoice(100, Map.of("identity.orderNumber", new Value("B-77", 70))));

        assertThat(assessed.at("/identity/orderNumber/doubts").isEmpty()).isTrue();
        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
    }

    // The model was unsure of the invoice as a whole: shown with the invoice, it stops nothing (ADR 0062).
    @Test
    void anAverageBelowItsThresholdOnlyMarks() {
        var assessed = assess(invoice(
                84,
                Map.of(
                        "identity.invoiceNumber", new Value("RE-2026-11-4711", 85),
                        "sender.name", new Value("Kaiser Bürobedarf GmbH", 85))));

        assertThat(assessed.get("average").asInt()).isEqualTo(84);
        assertThat(assessed.findValues("doubts")).allMatch(JsonNode::isEmpty);
        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
    }

    // A doubtful one means the gate may have decided wrongly: marked, as any value (ADR 0062).
    @Test
    void whatTheGateDecidedByIsJudgedAsAValue() {
        var assessed = assess(invoice(60, Map.of("identity.invoiceNumber", new Value("RE-2026-11-4711", 100))));

        assertThat(assessed.at("/document/kind/doubts").toString()).isEqualTo("[\"LOW_CONFIDENCE\"]");
        assertThat(assessed.at("/document/severalDocuments/doubts").toString()).isEqualTo("[\"LOW_CONFIDENCE\"]");
        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
    }

    // A person continued the invoice despite its stopping doubts (ADR 0061): those they confirmed no longer hold it;
    // one they did not confirm still does. Information is no open doubt to confirm (ADR 0062).
    @Test
    void confirmedDoubtsCountAsNoneAndOthersStill() {
        var read = invoice(
                100,
                Map.of(
                        "identity.invoiceDate", new Value("Mitte Oktober", 100),
                        "identity.deliveryDate", new Value("Mitte November", 100),
                        "identity.orderNumber", new Value("B-77", 40)));
        var date = new ValueDoubt("identity.invoiceDate", "NOT_A_DATE", "Mitte Oktober");
        var delivery = new ValueDoubt("identity.deliveryDate", "NOT_A_DATE", "Mitte November");
        var order = new ValueDoubt("identity.orderNumber", "LOW_CONFIDENCE", "B-77");

        var both = assess(read, places(read), Thresholds.DEFAULT, ARRIVED, Set.of(date, delivery));
        var one = assess(read, places(read), Thresholds.DEFAULT, ARRIVED, Set.of(date));

        // Every doubt found, with the value it is about; only the stopping ones are open to confirm.
        var found = Assessment.found(assess(read, places(read), Thresholds.DEFAULT, ARRIVED));
        assertThat(found).containsExactlyInAnyOrder(date, delivery, order);
        assertThat(Assessment.open(found, Set.of())).containsExactlyInAnyOrder(date, delivery);
        assertThat(both.get("status").asString()).isEqualTo("ANALYSED");
        // The doubts stay on the values, and the output names what it was judged by.
        assertThat(both.at("/identity/invoiceDate/doubts").toString()).isEqualTo("[\"NOT_A_DATE\"]");
        assertThat(both.get("confirmed").toString())
                .isEqualTo("[{\"field\":\"identity.deliveryDate\",\"doubt\":\"NOT_A_DATE\","
                        + "\"value\":\"Mitte November\"},"
                        + "{\"field\":\"identity.invoiceDate\",\"doubt\":\"NOT_A_DATE\","
                        + "\"value\":\"Mitte Oktober\"}]");
        assertThat(one.get("status").asString()).isEqualTo("ACTION_NEEDED");
        // Of another field, a confirmation covers nothing.
        assertThat(assess(
                                read,
                                places(read),
                                Thresholds.DEFAULT,
                                ARRIVED,
                                Set.of(date, new ValueDoubt("sender.vatId", "NOT_A_DATE", null)))
                        .get("status")
                        .asString())
                .isEqualTo("ACTION_NEEDED");
    }

    // A confirmation covers the value the person saw (ADR 0061): the same doubt of another value, as a correction to
    // another wrong one or a new reading brings, is not what they compared with the document.
    @Test
    void aConfirmationOfAnotherValueCoversNothing() {
        var read = invoice(100, Map.of("identity.invoiceDate", new Value("Mitte Oktober", 100)));

        var assessed = assess(
                read,
                places(read),
                Thresholds.DEFAULT,
                ARRIVED,
                Set.of(new ValueDoubt("identity.invoiceDate", "NOT_A_DATE", "Mitte November")));

        assertThat(assessed.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    @Test
    void anOrganizationsOwnThresholdsMark() {
        var read = invoice(100, Map.of("identity.invoiceNumber", new Value("RE-2026-11-4711", 80)));

        var strict = assess(read, places(read), new Thresholds(95, 90), ARRIVED);
        var lenient = assess(read, places(read), new Thresholds(50, 50), ARRIVED);

        assertThat(strict.at("/identity/invoiceNumber/doubts").toString()).isEqualTo("[\"LOW_CONFIDENCE\"]");
        assertThat(strict.get("thresholds").toString()).isEqualTo("{\"average\":95,\"minimum\":90}");
        assertThat(lenient.at("/identity/invoiceNumber/doubts").isEmpty()).isTrue();
        // Marked, not stopped (ADR 0062).
        assertThat(strict.get("status").asString()).isEqualTo("ANALYSED");
    }

    // The model's confidence never decides alone: a value it is sure of and that stands nowhere is made up or misread.
    @Test
    void aValueThatIsNotOnTheDocumentIsDoubtfulHoweverSureTheModelIs() {
        var read = invoice(100, Map.of("identity.invoiceNumber", new Value("RE-2026-11-4117", 100)));
        var places = places(read);
        ((ObjectNode) places.at("/identity/invoiceNumber")).put("status", "NOT_FOUND");

        var assessed = assess(read, places, Thresholds.DEFAULT, ARRIVED);

        assertThat(assessed.at("/identity/invoiceNumber/doubts").toString()).isEqualTo("[\"NOT_ON_THE_DOCUMENT\"]");
        // It may stand where the search did not find it: information (ADR 0062).
        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
    }

    // Until scans are read (#353), nothing shows that their values are printed.
    @Test
    void aValueOnAPageWithoutTextIsDoubtful() {
        var read = invoice(100, Map.of("sender.name", new Value("Kaiser Bürobedarf GmbH", 100)));
        var places = places(read);
        ((ObjectNode) places.at("/sender/name")).put("status", "NO_TEXT");

        var assessed = assess(read, places, Thresholds.DEFAULT, ARRIVED);

        assertThat(assessed.at("/sender/name/doubts").toString()).isEqualTo("[\"PAGE_WITHOUT_TEXT\"]");
        assertThat(assessed.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    @Test
    void aValueThatCannotBeReadAsWhatItShouldBeStops() {
        var assessed = assess(invoice(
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

    // The supplier may have printed it so, and the invoice stands: information (ADR 0062).
    @Test
    void aCheckDigitThatDoesNotFitStopsNothing() {
        var assessed = assess(invoice(100, Map.of("sender.vatId", new Value("DE811111114", 100))));

        assertThat(assessed.at("/sender/vatId/doubts").toString()).isEqualTo("[\"VAT_ID_CHECK_DIGIT\"]");
        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
    }

    @Test
    void anInvoiceDatedAfterTheDocumentArrivedIsDoubtful() {
        var assessed = assess(invoice(100, Map.of("identity.invoiceDate", new Value("19.11.2026", 100))));

        assertThat(assessed.at("/identity/invoiceDate/doubts").toString())
                .isEqualTo("[\"AFTER_THE_DOCUMENT_ARRIVED\"]");
        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
    }

    // An invoice sent by email arrives on the day it was written; one in advance names a delivery still to come.
    @Test
    void anInvoiceDatedOnTheDayOfArrivalAndADeliveryAheadHold() {
        var assessed = assess(invoice(
                100,
                Map.of(
                        "identity.invoiceDate", new Value("18.11.2026", 100),
                        "identity.deliveryDate", new Value("02.12.2026", 100))));

        assertThat(assessed.findValues("doubts")).allMatch(JsonNode::isEmpty);
        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
    }

    // A value not printed has no confidence to judge; one the law requires is missing where it belongs (ADR 0062).
    @Test
    void aValueThatIsNotPrintedIsNotJudgedAndLeavesTheAverageAlone() {
        var assessed = assess(read(100, Map.of("identity.invoiceNumber", new Value("RE-2026-11-4711", 90))));

        assertThat(assessed.at("/identity/invoiceDate").isNull()).isTrue();
        assertThat(assessed.at("/recipient/name").isNull()).isTrue();
        // (100 + 100 + 90) / 3, rounded down.
        assertThat(assessed.get("average").asInt()).isEqualTo(96);
        assertThat(missing(assessed)).contains("identity.invoiceDate", "recipient.name");
    }

    // § 14 (4) UStG (ADR 0062): a value the law requires that the document does not show stops the invoice, as a doubt
    // of its field without a value, which a continuation confirms as any other.
    @Test
    void aMissingRequiredValueStopsWhereItBelongs() {
        var read = invoice(100, Map.of());
        ((ObjectNode) read.get("identity")).putNull("invoiceNumber");
        var places = places(read);

        var assessed = assess(read, places, Thresholds.DEFAULT, ARRIVED);
        var missing = new ValueDoubt("identity.invoiceNumber", "REQUIRED_MISSING", null);

        assertThat(missing(assessed)).containsExactly("identity.invoiceNumber");
        // One source: the doubts alone say what is missing.
        assertThat(assessed.has("missing")).isFalse();
        assertThat(assessed.get("status").asString()).isEqualTo("ACTION_NEEDED");
        assertThat(Assessment.open(Assessment.found(assessed), Set.of())).containsExactly(missing);
        assertThat(assess(read, places, Thresholds.DEFAULT, ARRIVED, Set.of(missing))
                        .get("status")
                        .asString())
                .isEqualTo("ANALYSED");
    }

    // Nr. 6 is information only, as the product owner decided (ADR 0062).
    @Test
    void aMissingDateOfTheSupplyStopsNothing() {
        var assessed = assess(invoice(100, Map.of()));

        assertThat(assessed.at("/identity/deliveryDate").isNull()).isTrue();
        assertThat(assessed.at("/identity/servicePeriodStart").isNull()).isTrue();
        assertThat(missing(assessed)).isEmpty();
        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
    }

    // Call A reports a period printed as one text as its start alone; the end is read from it by the normalisation.
    @Test
    void aDoubtAboutAPeriodsEndReadFromItsStartIsADoubtAboutTheStart() {
        var assessed =
                assess(invoice(100, Map.of("identity.servicePeriodStart", new Value("30.11.2026 - 01.11.2026", 100))));

        assertThat(assessed.at("/identity/servicePeriodStart/doubts").toString())
                .isEqualTo("[\"PERIOD_ENDS_BEFORE_IT_STARTS\"]");
        assertThat(assessed.at("/identity/servicePeriodEnd").isNull()).isTrue();
        assertThat(assessed.get("status").asString()).isEqualTo("ACTION_NEEDED");
    }

    // One day is a period of that day (#402): its end is the same day, with the same doubt, said once.
    @Test
    void aDoubtfulDayAloneIsDoubtedOnce() {
        var assessed = assess(invoice(100, Map.of("identity.servicePeriodStart", new Value("17.11.2206", 100))));

        assertThat(assessed.at("/identity/servicePeriodStart/doubts").toString())
                .isEqualTo("[\"IMPLAUSIBLE_DATE\"]");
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

    /**
     * A reading with every value of call A that § 14 (4) UStG requires, each as sure as the gate unless given: an
     * invoice that the check of the required values lets through.
     */
    private ObjectNode invoice(int confidence, Map<String, Value> printed) {
        var complete = new java.util.HashMap<String, Value>();
        Map.of(
                        "identity.invoiceNumber", "RE-2026-11-4711",
                        "identity.invoiceDate", "16.11.2026",
                        "sender.name", "Kaiser Bürobedarf GmbH",
                        "sender.street", "Lindenstraße 4",
                        "sender.postcode", "10969",
                        "sender.city", "Berlin",
                        "sender.vatId", "DE811111113",
                        "recipient.name", "Muster GmbH",
                        "recipient.street", "Hauptstraße 1",
                        "recipient.postcode", "80331")
                .forEach((field, text) -> complete.put(field, new Value(text, confidence)));
        complete.put("recipient.city", new Value("München", confidence));
        complete.putAll(printed);
        return read(confidence, complete);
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
                "sender", List.of("name", "street", "postcode", "city", "vatId", "taxNumber"),
                "recipient", List.of("name", "street", "postcode", "city"));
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

    private static List<String> missing(JsonNode assessed) {
        return Assessment.missing(Assessment.found(assessed));
    }
}
