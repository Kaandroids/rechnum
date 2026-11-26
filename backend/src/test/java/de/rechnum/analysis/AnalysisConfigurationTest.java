package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.google.auth.oauth2.AccessToken;
import com.google.auth.oauth2.GoogleCredentials;
import de.rechnum.RechnumProperties;
import de.rechnum.RechnumProperties.Analysis.Model;
import de.rechnum.RechnumProperties.Analysis.Model.Provider;
import java.time.Instant;
import java.util.Date;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class AnalysisConfigurationTest {

    private static final GoogleCredentials CREDENTIALS = GoogleCredentials.create(
            new AccessToken("token", Date.from(Instant.now().plusSeconds(3600))));

    private final AnalysisConfiguration configuration = new AnalysisConfiguration();
    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void asksTheModelTheSettingsName() {
        var model = GeminiModel.configured(
                new Model(Provider.GEMINI, "rechnum", "gemini-3.5-flash-lite"), CREDENTIALS, json);

        assertThat(model.name()).isEqualTo("gemini-3.5-flash-lite");
    }

    // Customers are told the EU (ADR 0038): where Google processes a call is fixed in the code, no setting.
    @Test
    void geminiIsAskedInTheEuOnly() {
        assertThat(GeminiModel.LOCATION).isEqualTo("eu");
        assertThat(GeminiModel.ENDPOINT).hasScheme("https").hasHost("aiplatform.eu.rep.googleapis.com");
    }

    @Test
    void theRecordedModelNeedsNoSettingsOfGoogle() {
        assertThat(configuration.analysisModel(with(new Model(Provider.RECORDED, null, null)), json))
                .isInstanceOf(RecordedModel.class);
    }

    // Checked before any credentials are looked for, through the application's own wiring.
    @Test
    void refusesToStartWithGeminiHalfConfigured() {
        for (var incomplete : new Model[] {
            new Model(Provider.GEMINI, null, "gemini-3.5-flash-lite"),
            new Model(Provider.GEMINI, "rechnum", null),
            // An environment variable set to nothing.
            new Model(Provider.GEMINI, " ", "gemini-3.5-flash-lite"),
            new Model(Provider.GEMINI, "rechnum", "")
        }) {
            assertThatThrownBy(() -> configuration.analysisModel(with(incomplete), json))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("needs project and name");
        }
    }

    // The embeddings as the model: the stand-in wherever the recorded model answers, Gemini in the same project.
    @Test
    void embedsAsTheModelIsAsked() {
        assertThat(configuration.textEmbeddings(with(new Model(Provider.RECORDED, null, null))))
                .isInstanceOf(StandInEmbeddings.class);
        assertThat(GeminiEmbeddings.configured(
                                new Model(Provider.GEMINI, "rechnum", "gemini-3.5-flash-lite"), CREDENTIALS)
                        .name())
                .isEqualTo("gemini-embedding-2");
        // Without a project, the same clear refusal as the model's, whichever is made first.
        assertThatThrownBy(() -> configuration.textEmbeddings(with(new Model(Provider.GEMINI, " ", "gemini-3.5"))))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("needs project and name");
    }

    private static RechnumProperties with(Model model) {
        return new RechnumProperties(null, null, null, null, null, new RechnumProperties.Analysis(model));
    }
}
