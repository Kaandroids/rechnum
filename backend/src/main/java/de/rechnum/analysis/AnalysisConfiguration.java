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

    // As the model: a stand-in wherever the recorded model answers, Gemini in the same project otherwise (ADR 0054).
    @Bean
    TextEmbeddings textEmbeddings(RechnumProperties properties) {
        var model = properties.analysis().model();
        return switch (model.provider()) {
            case RECORDED -> new StandInEmbeddings();
            // With the credentials of the environment, as the model.
            case GEMINI -> GeminiEmbeddings.configured(model, null);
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
            AmountReading amounts,
            AmountNormalisation amountNormalisation,
            PositionReading positions,
            PositionNormalisation positionNormalisation,
            Assessment assessment) {
        // The gate right after call A: a document that is no invoice is not worked any further. A repeated invoice is
        // found as soon as its values are data, before they are looked for on the page. Call B only after both, so a
        // document that gets no invoice costs no second call (ADR 0050). Call C after call B: its positions are checked
        // against call B's amounts (ADR 0052).
        return new AnalysisPipeline(List.of(
                inspection,
                reading,
                gate,
                normalisation,
                repetition,
                amounts,
                amountNormalisation,
                positions,
                positionNormalisation,
                places,
                assessment));
    }
}
