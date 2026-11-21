package de.rechnum.analysis;

import java.io.IOException;
import java.io.UncheckedIOException;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;

/**
 * Lets only the sample documents through to the model. Until the contract with Google excludes its logging of prompts,
 * customers' documents must not be sent there (ADR 0038, #360): they hold personal data and what a tax advisor must
 * keep secret. A sample document is one the recordings know by its bytes, whatever its name.
 */
final class SampleDocumentsOnly implements AnalysisModel {

    private final AnalysisModel model;

    SampleDocumentsOnly(AnalysisModel model) {
        this.model = model;
    }

    @Override
    public ModelAnswer ask(ModelQuestion question) {
        if (!isSample(question.pdf())) {
            throw new NotASampleDocument();
        }
        return model.ask(question);
    }

    @Override
    public String name() {
        return model.name();
    }

    private static boolean isSample(byte[] file) {
        try {
            return new PathMatchingResourcePatternResolver()
                            .getResources("classpath*:analysis/recorded/*/" + RecordedModel.sha256(file) + ".json")
                            .length
                    > 0;
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** Asking again sends it no further either; a person may start the run again once the setting allows it. */
    static final class NotASampleDocument extends NoUseTryingAgain {

        NotASampleDocument() {
            super("Not sent to the model: only sample documents are, until rechnum.analysis.model.customer-documents"
                    + " allows customers' documents (ADR 0038, #360)");
        }
    }
}
