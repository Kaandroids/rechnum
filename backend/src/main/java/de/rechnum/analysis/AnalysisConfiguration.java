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

    // The order of a run that reads a document (ADR 0039).
    @Bean
    AnalysisPipeline documentPipeline(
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
            Assessment assessment,
            AnalysisOutcome outcome) {
        // The gate right after call A: a document that is no invoice is not worked any further. A repeated invoice is
        // found as soon as its values are data, before they are looked for on the page. Call B only after both, so a
        // document that gets no invoice costs no second call (ADR 0050). Call C after call B: its positions are checked
        // against call B's amounts (ADR 0052).
        return new AnalysisPipeline(
                AnalysisPipeline.Kind.DOCUMENT,
                List.of(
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
                        assessment),
                outcome);
    }

    // The order of a run that assigns accounts to an invoice's positions (ADR 0053). The steps after taking the invoice
    // follow with their own issues (#461, #462); until the choice is applied, a run leaves nothing behind.
    @Bean
    AnalysisPipeline accountsPipeline(
            InvoiceTaking taking,
            PositionDescribing describing,
            DescriptionEmbedding embedding,
            CandidateSearch candidates,
            AccountChoosing choosing) {
        return new AnalysisPipeline(
                AnalysisPipeline.Kind.ACCOUNTS,
                List.of(taking, describing, embedding, candidates, choosing),
                (organization, run, document, given) -> {});
    }
}
