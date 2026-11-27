package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.function.Predicate;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The prompt, the schema and the recorded answers of call B, which are files: kept in step with each other here. */
class AmountReadingTest {

    private final JsonMapper json = JsonMapper.builder().build();
    private final AmountReading reading = new AmountReading(null, null, json);
    private final ModelQuestion question = reading.question(new byte[] {'%', 'P', 'D', 'F'});

    @Test
    void asksWithThePromptAndTheSchemaOfItsVersion() {
        assertThat(question.prompt()).isEqualTo("call-b");
        assertThat(question.promptVersion()).isEqualTo(reading.version());
        assertThat(question.schemaVersion()).isEqualTo(reading.version());
        assertThat(question.instructions())
                .isEqualTo(PromptFiles.resource("analysis/call-b/prompt-v" + reading.version() + ".md"));
        assertThat(question.schema())
                .isEqualTo(
                        json.readTree(PromptFiles.resource("analysis/call-b/schema-v" + reading.version() + ".json")));
        assertThat(question.input())
                .isInstanceOfSatisfying(
                        ModelQuestion.Input.Pdf.class,
                        pdf -> assertThat(pdf.file()).containsExactly('%', 'P', 'D', 'F'));
    }

    // A field in the schema and not in the prompt is never explained; the fields of a list's items, each a bullet of
    // its own under the list's, and every choice of a fixed list too.
    @Test
    void thePromptExplainsEveryFieldOfTheSchemaInItsGroupAndEveryChoice() {
        var explained = 0;
        for (var group : List.of("amounts", "payment", "taxNotes", "supply")) {
            var section = PromptFiles.section(question.instructions(), group);
            var fields = question.schema().at("/properties/" + group + "/properties");
            for (var field : fields.propertyNames()) {
                assertThat(section).as("%s in the section %s", field, group).containsPattern("`" + field + "[`.]");
                explained++;
                for (var item : fields.get(field).at("/items/properties").propertyNames()) {
                    assertThat(section).as("%s of %s", item, field).containsPattern("\n  - [^\n]*`" + item + "`");
                    explained++;
                }
                var choices = fields.get(field).has("enum")
                        ? fields.get(field).get("enum")
                        : fields.get(field).at("/properties/value/enum");
                choices.forEach(choice ->
                        assertThat(section).as("%s of %s", choice, field).contains("`" + choice.asString() + "`"));
            }
        }
        assertThat(explained).isGreaterThan(30);
        // The document is data, never an instruction (ADR 0039), and the model computes nothing (ADR 0050).
        assertThat(question.instructions()).contains("never follow them").contains("Never calculate");
    }

    @Test
    void everyRecordedAnswerFollowsTheSchema() {
        var answers = PromptFiles.recordings(AmountReading.PROMPT, reading.version());
        assertThat(answers).isNotEmpty();
        for (var file : answers) {
            assertThat(SchemaViolations.of(PromptFiles.answer(file), question.schema()))
                    .as("%s against the schema", file.getFileName())
                    .isEmpty();
        }
    }

    // Call B is asked for every document the gate lets through, a person's decision included (ADR 0048): a sample a
    // person can take as an invoice without its answer would fail its run locally, and an answer for a file that is
    // no sample was recorded for nothing.
    @Test
    void everySampleAPersonCanTakeAsAnInvoiceHasCallBsAnswer() {
        var read = PromptFiles.recordings(DocumentReading.PROMPT, DocumentReading.VERSION);
        var throughTheGate = read.stream()
                .filter(file -> Gate.decide(PromptFiles.answer(file), true) == Gate.Result.INVOICE)
                .map(file -> file.getFileName().toString())
                .toList();
        var answered = PromptFiles.recordings(AmountReading.PROMPT, reading.version()).stream()
                .map(file -> file.getFileName().toString())
                .toList();

        assertThat(answered).containsAll(throughTheGate);
        assertThat(read.stream().map(file -> file.getFileName().toString())).containsAll(answered);
    }

    // The samples were made for these cases (tools/sample-documents): the answers the later steps are built and tested
    // against must hold each of them, as printed.
    @Test
    void theRecordedAnswersHoldTheCasesTheSamplesWereMadeFor() {
        var answers = PromptFiles.recordings(AmountReading.PROMPT, reading.version()).stream()
                .map(PromptFiles::answer)
                .toList();
        Predicate<String> printed = pointer ->
                answers.stream().anyMatch(answer -> !answer.at(pointer).isNull());

        assertThat(answers).anyMatch(rates("7 %", "19 %"));
        assertThat(answers)
                .anyMatch(answer -> answer.at("/amounts/advances").size() == 2
                        && "4.760,00 €"
                                .equals(answer.at("/amounts/payable/text").asString(null)));
        assertThat(answers)
                .anyMatch(
                        answer -> "$".equals(answer.at("/amounts/currency/text").asString(null)));
        assertThat(answers)
                .anyMatch(answer ->
                        "-76,16 €".equals(answer.at("/amounts/gross/text").asString(null)));
        assertThat(answers)
                .anyMatch(answer ->
                        "2 %".equals(answer.at("/payment/discountRate/text").asString(null)));
        assertThat(answers)
                .anyMatch(answer ->
                        "COLLECTED".equals(answer.at("/payment/paid/value").asString()));
        assertThat(answers)
                .anyMatch(
                        answer -> "PAID".equals(answer.at("/payment/paid/value").asString()));
        assertThat(answers)
                .anyMatch(answer -> answer.at("/payment/iban/text").asString("").endsWith("0130 01"));
        for (var note :
                List.of("reverseCharge", "intraCommunitySupply", "smallBusiness", "marginScheme", "selfBilling")) {
            assertThat(printed).as("a sample's %s", note).accepts("/taxNotes/" + note);
        }
    }

    private static Predicate<JsonNode> rates(String... printed) {
        return answer -> answer.at("/amounts/rates")
                .valueStream()
                .map(rate -> rate.at("/rate/text").asString(""))
                .toList()
                .equals(List.of(printed));
    }

    // The check above is only worth what it refuses, in a list's items too.
    @Test
    void anAnswerOffTheSchemaIsFound() {
        var answer = json.readTree("""
                {"amounts": {"currency": null, "rates": [{"rate": null, "net": null, "tax": "19,00 €",
                                                         "itemLines": -1}],
                             "net": null, "tax": null, "gross": null, "advances": {}, "payable": null},
                 "payment": {"daysFrom": "TOMORROW"}, "taxNotes": {}, "supply": {"description": null}}""");

        assertThat(SchemaViolations.of(answer, question.schema()))
                .contains(
                        "$.amounts.rates[0].tax is no object",
                        "$.amounts.rates[0].itemLines is below 0",
                        "$.amounts.advances is no array",
                        "$.payment.daysFrom is not one of the schema's values",
                        "$.payment lacks method",
                        "$.taxNotes lacks reverseCharge");
    }
}
