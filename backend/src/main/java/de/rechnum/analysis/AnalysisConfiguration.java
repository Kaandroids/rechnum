package de.rechnum.analysis;

import de.rechnum.RechnumProperties;
import java.util.List;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.databind.json.JsonMapper;

@Configuration(proxyBeanMethods = false)
class AnalysisConfiguration {

    @Bean
    AnalysisModel analysisModel(RechnumProperties properties, JsonMapper json) {
        var model = properties.analysis().model();
        return switch (model.provider()) {
            case RECORDED -> new RecordedModel();
            // With the credentials of the environment: the application does not start without them.
            case GEMINI -> guarded(model, GeminiModel.configured(model, null, json));
        };
    }

    /** The real model, kept to the sample documents unless the settings allow customers' documents (#360). */
    static AnalysisModel guarded(RechnumProperties.Analysis.Model settings, AnalysisModel real) {
        return Boolean.TRUE.equals(settings.customerDocuments()) ? real : new SampleDocumentsOnly(real);
    }

    // The order of a run (ADR 0039). The steps after call A follow with their own issues.
    @Bean
    AnalysisPipeline analysisPipeline(FileInspection inspection, DocumentReading reading) {
        return new AnalysisPipeline(List.of(inspection, reading));
    }
}
