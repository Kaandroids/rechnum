package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.analysis.Assessment.Thresholds;
import de.rechnum.analysis.Normalisation.NotAsCallAGivesIt;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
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
        // (100 + 96 + 90 + 99) / 4, rounded down.
        assertThat(assessed.get("average").asInt()).isEqualTo(96);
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

    @Test
    void theKindCountsAsAValue() {
        var assessed = assess(read(60, Map.of("identity.invoiceNumber", new Value("RE-2026-11-4711", 100))));

        assertThat(assessed.at("/document/kind/doubts").toString()).isEqualTo("[\"LOW_CONFIDENCE\"]");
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
        assertThat(assessed.get("average").asInt()).isEqualTo(95);
        assertThat(assessed.get("status").asString()).isEqualTo("ANALYSED");
    }

    @Test
    void anAnswerWithoutAConfidenceIsNotAsCallAGivesIt() {
        var read = read(100, Map.of("identity.invoiceNumber", new Value("RE-2026-11-4711", 90)));
        ((ObjectNode) read.at("/identity/invoiceNumber")).remove("confidence");

        assertThatThrownBy(() -> assess(read, places(read), Thresholds.DEFAULT, ARRIVED))
                .isInstanceOf(NotAsCallAGivesIt.class)
                .hasMessageContaining("identity.invoiceNumber has no confidence");
    }

    private JsonNode assess(ObjectNode read) {
        return assess(read, places(read), Thresholds.DEFAULT, ARRIVED);
    }

    // Normalised by the step itself, as in a run.
    private JsonNode assess(ObjectNode read, JsonNode places, Thresholds thresholds, LocalDate arrivedOn) {
        return json.valueToTree(Assessment.assess(
                read, json.valueToTree(Normalisation.normalise(read)), places, thresholds, arrivedOn));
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

    private ObjectNode read(int kindConfidence, Map<String, Value> printed) {
        var read = json.createObjectNode();
        read.putObject("document").putObject("kind").put("value", "RECHNUNG").put("confidence", kindConfidence);
        var groups = Map.of(
                "identity", List.of("invoiceNumber", "invoiceDate", "deliveryDate", "orderNumber"),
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
