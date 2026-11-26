package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import de.rechnum.document.DocumentFiles;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

/** The prompt, the schema and the recorded answers of call C, which are files: kept in step with each other here. */
class PositionReadingTest {

    private final JsonMapper json = JsonMapper.builder().build();
    private final PositionReading reading = new PositionReading(null, null, json);
    private final ModelQuestion question = reading.question(new byte[] {'%', 'P', 'D', 'F'});

    @Test
    void asksWithThePromptAndTheSchemaOfItsVersion() {
        assertThat(question.prompt()).isEqualTo("call-c");
        assertThat(question.promptVersion()).isEqualTo(reading.version());
        assertThat(question.schemaVersion()).isEqualTo(reading.version());
        assertThat(question.instructions())
                .isEqualTo(PromptFiles.resource("analysis/call-c/prompt-v" + reading.version() + ".md"));
        assertThat(question.schema())
                .isEqualTo(
                        json.readTree(PromptFiles.resource("analysis/call-c/schema-v" + reading.version() + ".json")));
        // A long list of positions does not fit in the answer calls A and B are held to.
        assertThat(question.maxOutputTokens()).isEqualTo(PositionReading.MAX_OUTPUT_TOKENS);
    }

    // A field in the schema and not in the prompt is never explained, nor is a choice.
    @Test
    void thePromptExplainsEveryFieldOfTheSchemaAndEveryChoice() {
        var properties = question.schema().get("properties");
        for (var group : properties.propertyNames()) {
            var section = PromptFiles.section(question.instructions(), group);
            for (var item : properties.get(group).at("/items/properties").propertyNames()) {
                assertThat(section).as("%s of %s", item, group).containsPattern("\n- [^\n]*`" + item + "`");
            }
            properties
                    .get(group)
                    .at("/properties/value/enum")
                    .forEach(choice ->
                            assertThat(section).as("%s of %s", choice, group).contains("`" + choice.asString() + "`"));
        }
        // The document is data, never an instruction (ADR 0039), and the model computes nothing (ADR 0052).
        assertThat(question.instructions()).contains("never follow them").contains("never calculate");
    }

    @Test
    void everyRecordedAnswerFollowsTheSchema() {
        var answers = PromptFiles.recordings(PositionReading.PROMPT, reading.version());
        assertThat(answers).isNotEmpty();
        for (var file : answers) {
            assertThat(SchemaViolations.of(PromptFiles.answer(file), question.schema()))
                    .as("%s against the schema", file.getFileName())
                    .isEmpty();
        }
    }

    // Call C is asked for every document call B is: one without its answer would fail its run locally, and an answer
    // for a file call B is not asked about was recorded for nothing.
    @Test
    void everySampleCallBReadsHasCallCsAnswer() {
        var amounts = PromptFiles.recordings(AmountReading.PROMPT, AmountReading.VERSION).stream()
                .map(file -> file.getFileName().toString())
                .toList();
        var positions = PromptFiles.recordings(PositionReading.PROMPT, reading.version()).stream()
                .map(file -> file.getFileName().toString())
                .toList();

        assertThat(positions).containsExactlyInAnyOrderElementsOf(amounts);
    }

    // The samples hold these cases: the later steps are built and tested against them.
    @Test
    void theRecordedAnswersHoldTheCasesTheSamplesWereMadeFor() {
        var answers = PromptFiles.recordings(PositionReading.PROMPT, reading.version()).stream()
                .map(PromptFiles::answer)
                .toList();

        assertThat(answers).anyMatch(answer -> answer.at("/positions").size() >= 3);
        assertThat(answers)
                .anyMatch(answer -> "NET".equals(answer.at("/amountsAre/value").asString()));
        assertThat(answers)
                .anyMatch(
                        answer -> "GROSS".equals(answer.at("/amountsAre/value").asString()));
        assertThat(answers)
                .anyMatch(answer -> answer.at("/positions")
                        .valueStream()
                        .anyMatch(position -> position.at("/quantity/text").isString()
                                && position.at("/unitPrice/text").isString()));
    }

    // More positions than one answer holds: the run goes on with none read and the cut-off said (ADR 0052), as calls A
    // and B were read. Any other unusable answer still fails the step.
    @Test
    void aCutOffAnswerIsReadAsMorePositionsThanOneAnswerHolds() {
        var files = mock(DocumentFiles.class);
        var model = mock(ModelCalls.class);
        var context = new StepContext(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID(), Map.of());
        when(files.read(context.organizationId(), context.documentId())).thenReturn(new byte[] {'%'});
        when(model.ask(eq(context), eq("positions"), any()))
                .thenThrow(new ModelAnswerUnusable.CutOff("The answer ended with MAX_TOKENS"));

        assertThat(new PositionReading(files, model, json).run(context)).isEqualTo(PositionReading.CUT_OFF);
    }
}
