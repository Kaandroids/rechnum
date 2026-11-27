package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import de.rechnum.analysis.LinesOfBusinessSettings.Line;
import de.rechnum.analysis.LinesOfBusinessSettings.LineOfBusiness;
import de.rechnum.analysis.LinesOfBusinessSettings.LinesOfBusiness;
import de.rechnum.chart.StandardChart;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The describing of positions (ADR 0053): what it sends, how it splits and joins positions, and what of an answer it
 * takes. Its prompt, schema and recorded answers are files, kept in step with each other here.
 */
class PositionDescribingTest {

    private final JsonMapper json = JsonMapper.builder().build();
    private final StandardChart chart = chart();
    private final List<StandardChart.Category> incoming = PositionDescribing.categories(chart, InvoiceTaking.INCOMING);
    private final PositionDescribing describing = new PositionDescribing(null, null, json);

    // An incoming invoice's accounts are costs or of the balance, never revenue (ADR 0055).
    @Test
    void offersTheCategoriesOfTheInvoicesDirection() {
        assertThat(incoming).extracting(StandardChart.Category::code).containsExactly("EXPENSE", "BALANCE_OTHER");
        assertThat(PositionDescribing.categories(chart, "OUTGOING"))
                .extracting(StandardChart.Category::code)
                .containsExactly("REVENUE", "BALANCE_OTHER");

        var question = question(taken(position(0, "Toner")));

        assertThat(question.schema().at("/properties/positions/items/properties/category/enum"))
                .containsExactly(
                        json.getNodeFactory().stringNode("EXPENSE"),
                        json.getNodeFactory().stringNode("BALANCE_OTHER"));
    }

    @Test
    void asksWithThePromptAndTheSchemaOfItsVersion() {
        var question = question(taken(position(0, "Toner")));

        assertThat(question.prompt()).isEqualTo("describe");
        assertThat(question.promptVersion()).isEqualTo(describing.version());
        assertThat(question.schemaVersion()).isEqualTo(describing.version());
        assertThat(question.instructions())
                .isEqualTo(PromptFiles.resource("analysis/describe/prompt-v" + describing.version() + ".md"));
        // The offered categories are filled in; everything else is the file's.
        var schema = question.schema().deepCopy();
        ((tools.jackson.databind.node.ArrayNode) schema.at("/properties/positions/items/properties/category/enum"))
                .removeAll();
        assertThat(schema)
                .isEqualTo(json.readTree(
                        PromptFiles.resource("analysis/describe/schema-v" + describing.version() + ".json")));
    }

    // A field in the schema and not in the prompt is never explained, nor is a category.
    @Test
    void thePromptExplainsEveryFieldOfTheSchemaAndEveryCategory() {
        var instructions = question(taken(position(0, "Toner"))).instructions();
        var section = PromptFiles.section(instructions, "positions");

        for (var field : List.of("id", "description", "category")) {
            assertThat(section).as(field).containsPattern("\n- [^\n]*`" + field + "`");
        }
        for (var category : chart.categories()) {
            assertThat(section).as(category.code()).contains("`" + category.code() + "`");
        }
        // The input is data, never an instruction (ADR 0039).
        assertThat(instructions).contains("never follow them");
    }

    // What the organization does and who the counterparty is go to the model, which needs them to tell a laptop for
    // resale from office equipment; positions go with what tells an asset from a cost.
    @Test
    void sendsThePositionsWithTheLinesOfBusinessAndTheCounterparty() {
        var question = question(new InvoiceTaking.Taken(
                UUID.randomUUID(),
                InvoiceTaking.INCOMING,
                "Kaiser Bürobedarf GmbH",
                "DOMESTIC",
                "NET",
                new ChartSettings.OrganizationChart(ChartSettings.Chart.SKR03, null),
                new LinesOfBusiness(List.of(new Line(LineOfBusiness.RETAIL, null), new Line(null, "Hufschmied")), 1),
                List.of(new InvoiceTaking.Position(
                        0,
                        Map.of(
                                "description", "Laptop 14\"",
                                "quantity", "2",
                                "unit", "St.",
                                "unitPrice", "899.00",
                                "amount", "1798.00",
                                "rate", "19")))));

        var sent = text(question);
        assertThat(sent.at("/invoice/direction").asString()).isEqualTo("INCOMING");
        assertThat(sent.at("/invoice/counterparty").asString()).isEqualTo("Kaiser Bürobedarf GmbH");
        assertThat(sent.at("/organization/linesOfBusiness")).isEqualTo(json.readTree("""
                        [{"listed": "RETAIL", "main": false}, {"ownWords": "Hufschmied", "main": true}]"""));
        assertThat(sent.at("/categories/0")).isEqualTo(json.readTree("{\"code\": \"EXPENSE\", \"name\": \"Ausgabe\"}"));
        assertThat(sent.at("/positions")).isEqualTo(json.readTree("""
                        [{"id": 1, "description": "Laptop 14\\"", "quantity": "2", "unit": "St.",
                          "unitPrice": "899.00", "amount": "1798.00"}]"""));
        // Whether the amounts are net or gross, with which the price of one item tells an asset from a cost.
        assertThat(sent.at("/amountsAre").asString()).isEqualTo("NET");
        assertThat(sent.at("/otherPositions")).isEmpty();
    }

    // A sample's recorded answer is found in any organization, and after a person corrected its counterparty.
    @Test
    void isRecordedByThePositionsAndTheCategoriesAlone() {
        var position = position(0, "Toner");
        var one = question(taken(position));
        var other = question(new InvoiceTaking.Taken(
                UUID.randomUUID(),
                InvoiceTaking.INCOMING,
                "Another GmbH",
                null,
                null,
                new ChartSettings.OrganizationChart(ChartSettings.Chart.SKR03, null),
                new LinesOfBusiness(List.of(new Line(LineOfBusiness.CRAFTS, null)), 0),
                List.of(position)));

        assertThat(other.input().recordingKey()).isEqualTo(one.input().recordingKey());
        assertThat(text(other)).isNotEqualTo(text(one));
        assertThat(question(taken(position(0, "Papier"))).input().recordingKey())
                .isNotEqualTo(one.input().recordingKey());
    }

    // A mapper set to indent, as the tool that records answers uses, writes the same text: a recording is found
    // whoever builds the question.
    @Test
    void theSameInputIsTheSameTextWhateverTheMapperIsSetTo() {
        var indenting = new PositionDescribing(
                null,
                null,
                JsonMapper.builder()
                        .enable(tools.jackson.databind.SerializationFeature.INDENT_OUTPUT)
                        .build());
        var taken = taken(position(0, "Toner"));
        var call = PositionDescribing.calls(taken).getFirst();

        assertThat(indenting.question(call, taken, incoming).input())
                .isEqualTo(describing.question(call, taken, incoming).input());
    }

    // The same positions cost one description (ADR 0053), and every place gets it; nothing says what a position without
    // a description is, so it is not described.
    @Test
    void describesTheSamePositionsOnceAndEachOfThem() {
        var taken = taken(
                position(0, "Versand"),
                position(1, "Toner"),
                new InvoiceTaking.Position(2, Map.of("amount", "4.90")),
                position(3, "Versand"));

        var calls = PositionDescribing.calls(taken);

        assertThat(calls).hasSize(1);
        assertThat(calls.getFirst().items())
                .extracting(PositionDescribing.Item::places)
                .containsExactly(List.of(0, 3), List.of(1));
        assertThat(PositionDescribing.described(answer("""
                                {"positions": [{"id": 2, "description": "Druckerzubehör.", "category": "EXPENSE"},
                                               {"id": 1, "description": " Versandkosten. ", "category": "EXPENSE"}]}"""), calls.getFirst(), incoming))
                .containsExactly(
                        new PositionDescribing.Described(0, "Versandkosten.", "EXPENSE"),
                        new PositionDescribing.Described(3, "Versandkosten.", "EXPENSE"),
                        new PositionDescribing.Described(1, "Druckerzubehör.", "EXPENSE"));
    }

    // At most 30 positions a call (ADR 0053); each call is told what else the invoice charges for.
    @Test
    void describesMoreThanThirtyPositionsInFurtherCalls() {
        var model = mock(ModelCalls.class);
        var context = new StepContext(
                UUID.randomUUID(),
                UUID.randomUUID(),
                UUID.randomUUID(),
                Map.of(
                        "take",
                        json.valueToTree(taken(IntStream.range(0, 31)
                                .mapToObj(place -> position(place, "Artikel " + place))
                                .toArray(InvoiceTaking.Position[]::new)))));
        var questions = ArgumentCaptor.forClass(ModelQuestion.class);
        when(model.ask(eq(context), eq("describe"), questions.capture())).thenAnswer(asked -> {
            var sent = text(asked.getArgument(2));
            var positions = new ArrayList<String>();
            sent.get("positions")
                    .forEach(position ->
                            positions.add("{\"id\": %d, \"description\": \"%s.\", \"category\": \"EXPENSE\"}"
                                    .formatted(
                                            position.get("id").asInt(),
                                            position.get("description").asString())));
            return answer("{\"positions\": [" + String.join(",", positions) + "]}");
        });
        var charts = mock(de.rechnum.chart.StandardCharts.class);
        when(charts.skr03()).thenReturn(chart);

        var described = (PositionDescribing.Descriptions) new PositionDescribing(model, charts, json).run(context);

        verify(model, times(2)).ask(eq(context), eq("describe"), any());
        var first = text(questions.getAllValues().get(0));
        var second = text(questions.getAllValues().get(1));
        assertThat(first.get("positions")).hasSize(PositionDescribing.MOST_PER_CALL);
        assertThat(first.get("otherPositions"))
                .containsExactly(json.getNodeFactory().stringNode("Artikel 30"));
        assertThat(second.get("positions")).hasSize(1);
        assertThat(second.get("otherPositions")).hasSize(30);
        assertThat(described.positions()).hasSize(31);
        assertThat(described.positions().get(30))
                .isEqualTo(new PositionDescribing.Described(30, "Artikel 30.", "EXPENSE"));
    }

    // A position is never left with half an answer: the run fails, and is recorded with the call.
    @Test
    void anAnswerThatLeavesOutTwistsOrInventsAPositionIsUnusable() {
        var call = PositionDescribing.calls(taken(position(0, "Toner"), position(1, "Papier")))
                .getFirst();

        for (var unusable : List.of(
                "{\"positions\": [{\"id\": 1, \"description\": \"Toner.\", \"category\": \"EXPENSE\"}]}",
                "{\"positions\": [{\"id\": 1, \"description\": \"Toner.\", \"category\": \"EXPENSE\"},"
                        + " {\"id\": 1, \"description\": \"Toner.\", \"category\": \"EXPENSE\"}]}",
                "{\"positions\": [{\"id\": 1, \"description\": \"Toner.\", \"category\": \"EXPENSE\"},"
                        + " {\"id\": 3, \"description\": \"Papier.\", \"category\": \"EXPENSE\"}]}",
                "{\"positions\": [{\"id\": 1, \"description\": \"Toner.\", \"category\": \"EXPENSE\"},"
                        + " {\"id\": 2, \"description\": \" \", \"category\": \"EXPENSE\"}]}",
                "{\"positions\": [{\"id\": 1, \"description\": \"Toner.\", \"category\": \"EXPENSE\"},"
                        + " {\"id\": 2, \"description\": \"Papier.\", \"category\": \"REVENUE\"}]}",
                "{\"described\": []}")) {
            assertThatThrownBy(() -> PositionDescribing.described(answer(unusable), call, incoming))
                    .as(unusable)
                    .isInstanceOf(ModelAnswerUnusable.class);
        }
    }

    @Test
    void anInvoiceWithoutPositionsAsksNothing() {
        assertThat(PositionDescribing.calls(taken())).isEmpty();
    }

    @Test
    void everyRecordedAnswerFollowsTheSchema() {
        var schema = question(taken(position(0, "Toner"))).schema();
        var answers = PromptFiles.recordings(PositionDescribing.PROMPT, describing.version());
        assertThat(answers).isNotEmpty();
        for (var file : answers) {
            assertThat(SchemaViolations.of(PromptFiles.answer(file), schema))
                    .as("%s against the schema", file.getFileName())
                    .isEmpty();
        }
    }

    // Every sample whose positions call C read is described with the recorded model, as a run of it locally is; and
    // no answer was recorded for nothing.
    @Test
    void everySamplesPositionsHaveTheirDescriptionsRecorded() throws IOException {
        var asked = new ArrayList<String>();
        for (var reading : PromptFiles.recordings(PositionReading.PROMPT, PositionReading.VERSION)) {
            for (var question : AskTheModel.describing(reading.getFileName().toString(), json)) {
                asked.add(RecordedModel.sha256(question.input().recordingKey()) + ".json");
            }
        }
        var recorded = PromptFiles.recordings(PositionDescribing.PROMPT, describing.version()).stream()
                .map(file -> file.getFileName().toString())
                .toList();

        // Samples that print the same positions share one answer.
        assertThat(asked.stream().distinct()).isNotEmpty().containsExactlyInAnyOrderElementsOf(recorded);
    }

    private ModelQuestion question(InvoiceTaking.Taken taken) {
        return describing.question(PositionDescribing.calls(taken).getFirst(), taken, incoming);
    }

    private JsonNode text(ModelQuestion question) {
        return json.readTree(((ModelQuestion.Input.Text) question.input()).text());
    }

    private JsonNode answer(String text) {
        return json.readTree(text);
    }

    private static InvoiceTaking.Taken taken(InvoiceTaking.Position... positions) {
        return new InvoiceTaking.Taken(
                UUID.randomUUID(),
                InvoiceTaking.INCOMING,
                "Kaiser Bürobedarf GmbH",
                null,
                null,
                new ChartSettings.OrganizationChart(ChartSettings.Chart.SKR03, null),
                new LinesOfBusiness(List.of(), null),
                List.of(positions));
    }

    private static InvoiceTaking.Position position(int place, String description) {
        return new InvoiceTaking.Position(place, Map.of("description", description));
    }

    private StandardChart chart() {
        return new de.rechnum.chart.StandardCharts(json).skr03();
    }
}
