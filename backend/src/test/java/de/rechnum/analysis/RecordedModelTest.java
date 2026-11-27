package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class RecordedModelTest {

    private static final byte[] KNOWN = "%PDF-1.7 a file the recordings know".getBytes(StandardCharsets.US_ASCII);

    private final RecordedModel model = new RecordedModel();

    @Test
    void givesTheAnswerRecordedForTheFileAndThePromptVersion() {
        var answer = model.ask(question("sample", 2, KNOWN));

        assertThat(answer.text().strip()).isEqualTo("{\"number\": \"RE-2026-11-4711\"}");
        assertThat(answer.finishReason()).isEqualTo(ModelAnswer.COMPLETE);
        // Nobody was asked and nothing was paid.
        assertThat(answer.model()).isEqualTo("recorded");
        assertThat(answer.inputTokens() + answer.outputTokens() + answer.thinkingTokens())
                .isZero();
    }

    // An answer recorded for one version of a prompt says nothing about another, nor about another file.
    @Test
    void hasNoAnswerForAnotherFileOrAnotherVersionOfThePrompt() {
        assertThatThrownBy(() -> model.ask(question("sample", 1, KNOWN)))
                .isInstanceOf(RecordedModel.NoRecordedAnswer.class)
                .isInstanceOf(NoUseTryingAgain.class)
                .hasMessageContaining("sample v1");
        assertThatThrownBy(
                        () -> model.ask(question("sample", 2, "%PDF-1.7 another".getBytes(StandardCharsets.US_ASCII))))
                .isInstanceOf(RecordedModel.NoRecordedAnswer.class)
                .isInstanceOf(NoUseTryingAgain.class);
    }

    // A text's answer goes by the part a sample document gives it, not by what the organization's settings add.
    @Test
    void findsATextsAnswerByThePartTheSampleGivesIt() {
        var known = new String(KNOWN, StandardCharsets.US_ASCII);

        var answer = model.ask(question("sample", 2, new ModelQuestion.Input.Text("Settings and " + known, known)));

        assertThat(answer.text().strip()).isEqualTo("{\"number\": \"RE-2026-11-4711\"}");
        assertThatThrownBy(() -> model.ask(question("sample", 2, new ModelQuestion.Input.Text(known, "another"))))
                .isInstanceOf(RecordedModel.NoRecordedAnswer.class);
    }

    private static ModelQuestion question(String prompt, int version, byte[] pdf) {
        return question(prompt, version, new ModelQuestion.Input.Pdf(pdf));
    }

    private static ModelQuestion question(String prompt, int version, ModelQuestion.Input input) {
        return new ModelQuestion(
                prompt,
                version,
                "Read the invoice's number.",
                1,
                JsonMapper.builder().build().readTree("{}"),
                input);
    }
}
