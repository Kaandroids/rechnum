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
            case GEMINI -> GeminiModel.configured(model, null, json);
        };
    }

    // The order of a run (ADR 0039). The steps after these follow with their own issues.
    @Bean
    AnalysisPipeline analysisPipeline(
            FileInspection inspection,
            DocumentReading reading,
            Normalisation normalisation,
            ValuePlaces places,
            Gate gate,
            Repetition repetition,
            Assessment assessment) {
        // The gate right after call A: a document that is no invoice is not worked any further. A repeated invoice is
        // found as soon as its values are data, before they are looked for on the page.
        return new AnalysisPipeline(List.of(inspection, reading, gate, normalisation, repetition, places, assessment));
    }
}
