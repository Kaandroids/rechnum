package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import de.rechnum.RechnumProperties.Analysis.Model;
import de.rechnum.RechnumProperties.Analysis.Model.Provider;
import java.io.IOException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ClassPathResource;
import tools.jackson.databind.json.JsonMapper;

/** Until the contract with Google allows more, only sample documents reach the real model (ADR 0038, #360). */
class SampleDocumentsOnlyTest {

    private final List<ModelQuestion> asked = new ArrayList<>();
    private final AnalysisModel real = new AnalysisModel() {
        @Override
        public ModelAnswer ask(ModelQuestion question) {
            asked.add(question);
            return new ModelAnswer(
                    "{}", "gemini-3.5-flash-lite", "gemini-3.5-flash-lite", "eu", "STOP", 1, 1, 0, Duration.ZERO);
        }

        @Override
        public String name() {
            return "gemini-3.5-flash-lite";
        }
    };

    @Test
    void aSampleDocumentIsSentOn() throws IOException {
        var guarded = AnalysisConfiguration.guarded(settings(null), real);

        var answer = guarded.ask(question(sample()));

        assertThat(answer.text()).isEqualTo("{}");
        assertThat(asked).hasSize(1);
        assertThat(guarded.name()).isEqualTo("gemini-3.5-flash-lite");
    }

    // A customer's document: not sent, and the step fails in a way that is not tried again by itself.
    @Test
    void anyOtherDocumentIsNotSentUnlessTheSettingsAllowCustomersDocuments() throws IOException {
        var other = sample();
        other[other.length - 1] ^= 1;

        for (var setting : new Boolean[] {null, false}) {
            assertThatThrownBy(() -> AnalysisConfiguration.guarded(settings(setting), real)
                            .ask(question(other)))
                    .isInstanceOf(NoUseTryingAgain.class)
                    .hasMessageContaining("only sample documents");
        }
        assertThat(asked).isEmpty();

        AnalysisConfiguration.guarded(settings(true), real).ask(question(other));

        assertThat(asked).hasSize(1);
    }

    private static Model settings(Boolean customerDocuments) {
        return new Model(Provider.GEMINI, "rechnum", "gemini-3.5-flash-lite", customerDocuments);
    }

    private static ModelQuestion question(byte[] pdf) {
        return new ModelQuestion(
                "call-a",
                1,
                "Read the invoice.",
                1,
                JsonMapper.builder().build().readTree("{}"),
                pdf);
    }

    private static byte[] sample() throws IOException {
        return new ClassPathResource("analysis/samples/RE-2026-11-4711_Kaiser_Buerobedarf.pdf").getContentAsByteArray();
    }
}
