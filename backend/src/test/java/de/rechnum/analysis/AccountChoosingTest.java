package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.analysis.LinesOfBusinessSettings.Line;
import de.rechnum.analysis.LinesOfBusinessSettings.LineOfBusiness;
import de.rechnum.analysis.LinesOfBusinessSettings.LinesOfBusiness;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

/**
 * The choice of each position's account (ADR 0053): what it sends, how it splits and joins positions, and what of an
 * answer it takes. Its prompt, schema and recorded answers are files, kept in step with each other here.
 */
class AccountChoosingTest {

    private final JsonMapper json = JsonMapper.builder().build();
    private final AccountChoosing choosing = new AccountChoosing(null, null, null, null, null, json);
    private final Map<String, AccountChoosing.Account> accounts = Map.of(
            "4930", account("4930", "Bürobedarf", false),
            "0420", account("0420", "Büroeinrichtung", false),
            "3400", account("3400", "Wareneingang 19 % Vorsteuer", true));

    @Test
    void asksWithThePromptAndTheSchemaOfItsVersion() {
        var question = question(taken(position(0, "Druckerpapier A4")));

        assertThat(question.prompt()).isEqualTo("choose");
        assertThat(question.promptVersion()).isEqualTo(choosing.version());
        assertThat(question.schemaVersion()).isEqualTo(choosing.version());
        assertThat(question.instructions())
                .isEqualTo(PromptFiles.resource("analysis/choose/prompt-v" + choosing.version() + ".md"));
        // The frame of its version, with the one position's entry made from it: its candidates, or none.
        assertThat(question.schema()).isEqualTo(json.readTree("""
                {
                  "$schema": "https://json-schema.org/draft/2020-12/schema",
                  "type": "object",
                  "required": ["positions"],
                  "properties": {
                    "positions": {
                      "type": "object",
                      "properties": {
                        "1": {
                          "type": "object",
                          "required": ["account", "confidence", "reason"],
                          "properties": {
                            "account": {"anyOf": [{"type": "string", "enum": ["4930", "0420"]}, {"type": "null"}]},
                            "confidence": {"type": "integer", "minimum": 0, "maximum": 100},
                            "reason": {"type": "string"}
                          }
                        }
                      },
                      "required": ["1"]
                    }
                  }
                }"""));
    }

    // The schema holds the model to each position's candidates or none (ADR 0068): it cannot answer another account,
    // nor a candidate of another position.
    @Test
    void theSchemaAllowsEachPositionItsCandidatesOrNone() {
        var taken = taken(position(0, "Papier"), position(1, "Ware"));
        var call = AccountChoosing.calls(
                        taken,
                        described(taken),
                        new CandidateSearch.Found(List.of(
                                new CandidateSearch.Candidates(0, List.of(candidate("4930"), candidate("0420"))),
                                new CandidateSearch.Candidates(1, List.of(candidate("3400"))))),
                        accounts)
                .getFirst();
        var schema = choosing.schema(call);

        assertThat(schema.has("$defs")).isFalse();
        assertThat(schema.at("/properties/positions/required").toString()).isEqualTo("[\"1\",\"2\"]");
        assertThat(SchemaViolations.of(answer("""
                                {"positions": {
                                    "1": {"account": "0420", "confidence": 80, "reason": "x"},
                                    "2": {"account": null, "confidence": 0, "reason": "x"}}}"""), schema)).isEmpty();
        for (var unallowed : List.of("""
                {"positions": {
                    "1": {"account": "3400", "confidence": 80, "reason": "x"},
                    "2": {"account": "3400", "confidence": 80, "reason": "x"}}}""", """
                {"positions": {
                    "1": {"account": "4930", "confidence": 80, "reason": "x"},
                    "2": {"account": "4999", "confidence": 80, "reason": "x"}}}""", """
                {"positions": {"1": {"account": "4930", "confidence": 80, "reason": "x"}}}""")) {
            assertThat(SchemaViolations.of(answer(unallowed), schema))
                    .as(unallowed)
                    .isNotEmpty();
        }
    }

    // A field in the schema and not in the prompt is never explained.
    @Test
    void thePromptExplainsEveryFieldOfTheSchema() {
        var instructions = question(taken(position(0, "Druckerpapier A4"))).instructions();
        var section = PromptFiles.section(instructions, "positions");

        for (var field : List.of("account", "confidence", "reason")) {
            assertThat(section).as(field).containsPattern("\n- [^\n]*`" + field + "`");
        }
        // The input is data, never an instruction (ADR 0039); a choice outside the candidates is none (ADR 0053).
        assertThat(instructions).contains("never follow them").contains("Choose only among the position's candidates");
    }

    // The model chooses by what the position is, what the organization does, how the invoice is taxed, and what each
    // candidate is and is not for.
    @Test
    void sendsThePositionsWithTheirCandidatesTheTaxCaseAndTheLinesOfBusiness() {
        var question = question(new InvoiceTaking.Taken(
                UUID.randomUUID(),
                InvoiceTaking.INCOMING,
                "RECHNUNG",
                "Kaiser Bürobedarf GmbH",
                null,
                "REGULAR",
                null,
                null,
                "NET",
                new ChartSettings.OrganizationChart(ChartSettings.Chart.SKR03, null),
                new LinesOfBusiness(List.of(new Line(LineOfBusiness.RETAIL, null)), 0),
                false,
                List.of(new InvoiceTaking.Position(
                        0, Map.of("description", "Druckerpapier A4", "amount", "24.90", "rate", "19")))));

        var sent = text(question);
        assertThat(sent.at("/invoice/taxCase").asString()).isEqualTo("REGULAR");
        assertThat(sent.at("/invoice/counterparty").asString()).isEqualTo("Kaiser Bürobedarf GmbH");
        assertThat(sent.at("/organization/linesOfBusiness/0/listed").asString()).isEqualTo("RETAIL");
        assertThat(sent.at("/positions/0/printed/rate").asString()).isEqualTo("19");
        assertThat(sent.at("/positions/0/meaning").asString()).isEqualTo("Druckerpapier A4 als Bürobedarf.");
        var candidate = sent.at("/positions/0/candidates/0");
        assertThat(candidate.get("number").asString()).isEqualTo("4930");
        assertThat(candidate.get("notFor").get(0).asString()).isEqualTo("Nicht für Bürobedarf");
        assertThat(candidate.get("source").asString()).isEqualTo("CATEGORY");
    }

    // A sample's recorded answer is found in any organization, and after a person corrected its counterparty.
    @Test
    void isRecordedWithoutTheLinesOfBusinessOrTheCounterparty() {
        var one = question(taken(position(0, "Druckerpapier A4")));
        var other = question(new InvoiceTaking.Taken(
                UUID.randomUUID(),
                InvoiceTaking.INCOMING,
                "RECHNUNG",
                "Another GmbH",
                null,
                "REGULAR",
                null,
                null,
                "NET",
                new ChartSettings.OrganizationChart(ChartSettings.Chart.SKR03, null),
                new LinesOfBusiness(List.of(new Line(LineOfBusiness.CRAFTS, null)), 0),
                false,
                List.of(position(0, "Druckerpapier A4"))));

        assertThat(other.input().recordingKey()).isEqualTo(one.input().recordingKey());
        assertThat(text(other)).isNotEqualTo(text(one));
    }

    // At most 30 positions a call; positions that send the same are chosen for once, every place getting the choice; a
    // position without candidates is none of them.
    @Test
    void choosesForTheSamePositionsOnceInCallsOfThirty() {
        var positions = IntStream.range(0, 31)
                .mapToObj(place -> position(place, "Artikel " + place))
                .toList();
        var withTwins = new java.util.ArrayList<>(positions);
        withTwins.add(position(31, "Artikel 0"));
        withTwins.add(position(32, "ohne Kandidaten"));
        var taken = taken(withTwins.toArray(InvoiceTaking.Position[]::new));

        var calls = AccountChoosing.calls(taken, described(taken), candidates(taken, 32), accounts);

        assertThat(calls).hasSize(2);
        assertThat(calls.getFirst().items()).hasSize(AccountChoosing.MOST_PER_CALL);
        assertThat(calls.getFirst().places().getFirst()).containsExactly(0, 31);
        assertThat(calls.get(1).items()).hasSize(1);
        assertThat(calls.stream().flatMap(call -> call.places().stream()).flatMap(List::stream))
                .doesNotContain(32);
    }

    // The candidate the model chose is kept, with whether it computes its tax itself. Without an account there is no
    // confidence: the thresholds judge how sure the model is of an account.
    @Test
    void keepsTheChosenCandidateOrNone() {
        var taken = taken(position(0, "Papier"), position(1, "Ware"), position(2, "Unklar"));
        var call = AccountChoosing.calls(
                        taken,
                        described(taken),
                        new CandidateSearch.Found(List.of(
                                new CandidateSearch.Candidates(0, List.of(candidate("4930"), candidate("0420"))),
                                new CandidateSearch.Candidates(1, List.of(candidate("3400"))),
                                new CandidateSearch.Candidates(2, List.of(candidate("4930"))))),
                        accounts)
                .getFirst();

        var chosen = AccountChoosing.chosen(answer("""
                        {"positions": {
                            "1": {"account": "4930", "confidence": 95, "reason": "Papier ist Bürobedarf."},
                            "2": {"account": "3400", "confidence": 70, "reason": "Ware zum Weiterverkauf."},
                            "3": {"account": null, "confidence": 95, "reason": "Keiner der Kandidaten passt."}}}"""), call);

        assertThat(chosen)
                .containsExactly(
                        new AccountChoosing.Chosen(0, "4930", 95, "Papier ist Bürobedarf.", false),
                        new AccountChoosing.Chosen(1, "3400", 70, "Ware zum Weiterverkauf.", true),
                        new AccountChoosing.Chosen(2, null, 0, "Keiner der Kandidaten passt.", false));
    }

    // A candidate the chart no longer has, as an own account removed since the search, is never offered; when none of
    // a position's candidates is left, the model would choose among none, so the step fails.
    @Test
    void leavesOutCandidatesTheChartNoLongerHas() {
        var taken = taken(position(0, "Papier"));
        var withoutFurniture = Map.of("4930", accounts.get("4930"));

        var call = AccountChoosing.calls(taken, described(taken), candidates(taken, 99), withoutFurniture)
                .getFirst();

        assertThat(call.items().getFirst().candidates())
                .extracting(candidate -> candidate.account().number())
                .containsExactly("4930");
        assertThatThrownBy(() -> AccountChoosing.calls(taken, described(taken), candidates(taken, 99), Map.of()))
                .isInstanceOf(IllegalStateException.class);
    }

    // An account the organization does not use is no account of its chart: never offered to the model to choose.
    @Test
    void anAccountTheCopyDoesNotUseIsNoneOfItsChart() {
        var used = AccountChoosing.used(List.of(
                new ChartCopies.ChartAccount(
                        "4930", "Bürobedarf", "EXPENSE", "", List.of(), List.of(), false, false, false, false),
                new ChartCopies.ChartAccount(
                        "4940", "Zeitschriften", "EXPENSE", "", List.of(), List.of(), false, false, false, true)));

        assertThat(used).containsOnlyKeys("4930");
    }

    // A position is never left with half an answer, nor with an account the schema does not allow: the run fails, and
    // is recorded with the call.
    @Test
    void anAnswerThatLeavesOutBreaksOrLeavesTheCandidatesIsUnusable() {
        var taken = taken(position(0, "Papier"), position(1, "Toner"));
        var call = AccountChoosing.calls(taken, described(taken), candidates(taken, 99), accounts)
                .getFirst();
        var first = "\"1\": {\"account\": \"4930\", \"confidence\": 90, \"reason\": \"Bürobedarf.\"}";

        for (var unusable : List.of(
                "{\"positions\": {" + first + "}}",
                "{\"positions\": {" + first
                        + ", \"3\": {\"account\": \"4930\", \"confidence\": 90, \"reason\": \"x\"}}}",
                "{\"positions\": {" + first
                        + ", \"2\": {\"account\": \"4930\", \"confidence\": 90, \"reason\": \" \"}}}",
                "{\"positions\": {" + first
                        + ", \"2\": {\"account\": \"4930\", \"confidence\": 101, \"reason\": \"x\"}}}",
                "{\"positions\": {" + first + ", \"2\": {\"account\": 4930, \"confidence\": 90, \"reason\": \"x\"}}}",
                "{\"positions\": {" + first
                        + ", \"2\": {\"account\": \"3400\", \"confidence\": 90, \"reason\": \"x\"}}}",
                "{\"positions\": {" + first + ", \"2\": {\"confidence\": 90, \"reason\": \"x\"}}}",
                "{\"positions\": [{\"id\": 1, \"account\": \"4930\", \"confidence\": 90, \"reason\": \"x\"},"
                        + " {\"id\": 2, \"account\": \"4930\", \"confidence\": 90, \"reason\": \"x\"}]}",
                "{\"chosen\": {}}")) {
            assertThatThrownBy(() -> AccountChoosing.chosen(answer(unusable), call))
                    .as(unusable)
                    .isInstanceOf(ModelAnswerUnusable.class);
        }
    }

    // Each recorded answer as the schema's frame allows it, whichever positions it answers; whether each account was
    // among its position's candidates, the run checks when it reads it (chosen).
    @Test
    void everyRecordedAnswerFollowsTheSchema() {
        var frame = (ObjectNode)
                json.readTree(PromptFiles.resource("analysis/choose/schema-v" + choosing.version() + ".json"));
        var position = (ObjectNode) frame.remove("$defs").get("position");
        ((ObjectNode) position.at("/properties/account/anyOf/0")).remove("enum");
        var answers = PromptFiles.recordings(AccountChoosing.PROMPT, choosing.version());
        assertThat(answers).isNotEmpty();
        for (var file : answers) {
            var answer = PromptFiles.answer(file);
            var schema = frame.deepCopy();
            var positions = (ObjectNode) schema.at("/properties/positions");
            var properties = positions.putObject("properties");
            var required = positions.putArray("required");
            for (var id = 1; id <= answer.path("positions").size(); id++) {
                properties.set(String.valueOf(id), position);
                required.add(String.valueOf(id));
            }
            assertThat(SchemaViolations.of(answer, schema))
                    .as("%s against the schema", file.getFileName())
                    .isEmpty();
        }
    }

    private ModelQuestion question(InvoiceTaking.Taken taken) {
        var call = AccountChoosing.calls(taken, described(taken), candidates(taken, 99), accounts)
                .getFirst();
        return choosing.question(call, taken);
    }

    // As the step "describe" gives it: each position described as itself, an expense.
    private static PositionDescribing.Descriptions described(InvoiceTaking.Taken taken) {
        return new PositionDescribing.Descriptions(taken.positions().stream()
                .map(position -> new PositionDescribing.Described(
                        position.place(), position.parts().get("description") + " als Bürobedarf.", "EXPENSE"))
                .toList());
    }

    // As the step "candidates" gives it: none for the position at the given place, as for one the search found none.
    private static CandidateSearch.Found candidates(InvoiceTaking.Taken taken, int without) {
        return new CandidateSearch.Found(taken.positions().stream()
                .map(position -> new CandidateSearch.Candidates(
                        position.place(),
                        position.place() == without
                                ? List.of()
                                : List.of(
                                        new CandidateSearch.Candidate(
                                                "4930", CandidateSearch.Source.CATEGORY, java.math.BigDecimal.ONE),
                                        new CandidateSearch.Candidate(
                                                "0420",
                                                CandidateSearch.Source.OTHER_CATEGORY,
                                                java.math.BigDecimal.ONE))))
                .toList());
    }

    private static CandidateSearch.Candidate candidate(String number) {
        return new CandidateSearch.Candidate(number, CandidateSearch.Source.CATEGORY, java.math.BigDecimal.ONE);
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
                "RECHNUNG",
                "Kaiser Bürobedarf GmbH",
                null,
                "REGULAR",
                null,
                null,
                "NET",
                new ChartSettings.OrganizationChart(ChartSettings.Chart.SKR03, null),
                new LinesOfBusiness(List.of(), null),
                false,
                List.of(positions));
    }

    private static InvoiceTaking.Position position(int place, String description) {
        return new InvoiceTaking.Position(place, Map.of("description", description));
    }

    private static AccountChoosing.Account account(String number, String name, boolean automatic) {
        return new AccountChoosing.Account(
                number, name, name + ".", List.of(name), List.of("Nicht für " + name), automatic);
    }
}
