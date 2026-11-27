package de.rechnum.analysis;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Duration;
import java.util.HexFormat;
import org.springframework.core.io.ClassPathResource;

/**
 * Stands in for the model with answers recorded beforehand, one per document and prompt version. Used locally, in tests
 * and in CI: nothing is sent to anyone and nothing is paid, and the same file always gets the same answer.
 *
 * <p>An answer is found by the file's bytes, or by the part of a text a sample document gives it:
 * {@code analysis/recorded/<prompt>-v<version>/<sha256 of them>.json}.
 */
final class RecordedModel implements AnalysisModel {

    static final String NAME = "recorded";

    @Override
    public ModelAnswer ask(ModelQuestion question) {
        var recording = new ClassPathResource("analysis/recorded/%s-v%d/%s.json"
                .formatted(
                        question.prompt(),
                        question.promptVersion(),
                        sha256(question.input().recordingKey())));
        if (!recording.exists()) {
            // Not an input the recordings know: with the recorded model only the sample documents are analysed.
            throw new NoRecordedAnswer(
                    "No answer is recorded for this input and " + question.prompt() + " v" + question.promptVersion());
        }
        try (var answer = recording.getInputStream()) {
            return new ModelAnswer(
                    new String(answer.readAllBytes(), StandardCharsets.UTF_8),
                    NAME,
                    NAME,
                    "none",
                    ModelAnswer.COMPLETE,
                    0,
                    0,
                    0,
                    Duration.ZERO);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    @Override
    public String name() {
        return NAME;
    }

    /** Asking again finds no recording either. */
    static final class NoRecordedAnswer extends NoUseTryingAgain {

        NoRecordedAnswer(String message) {
            super(message);
        }
    }

    static String sha256(byte[] file) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(file));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("Every Java platform has SHA-256", e);
        }
    }
}
