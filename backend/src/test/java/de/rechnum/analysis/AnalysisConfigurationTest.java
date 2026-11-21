package de.rechnum.analysis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.google.auth.oauth2.AccessToken;
import com.google.auth.oauth2.GoogleCredentials;
import de.rechnum.RechnumProperties;
import de.rechnum.RechnumProperties.Analysis.Model;
import de.rechnum.RechnumProperties.Analysis.Model.Provider;
import java.net.URI;
import java.time.Instant;
import java.util.Date;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

class AnalysisConfigurationTest {

    private static final URI EU = URI.create("https://aiplatform.eu.rep.googleapis.com");
    private static final GoogleCredentials CREDENTIALS = GoogleCredentials.create(
            new AccessToken("token", Date.from(Instant.now().plusSeconds(3600))));

    private final AnalysisConfiguration configuration = new AnalysisConfiguration();
    private final JsonMapper json = JsonMapper.builder().build();

    @Test
    void asksGeminiWhereTheSettingsSay() {
        var model = GeminiModel.configured(
                new Model(Provider.GEMINI, "rechnum", "eu", EU, "gemini-3.5-flash-lite"), CREDENTIALS, json);

        assertThat(model.name()).isEqualTo("gemini-3.5-flash-lite");
    }

    @Test
    void theRecordedModelNeedsNoSettingsOfGoogle() {
        assertThat(configuration.analysisModel(with(new Model(Provider.RECORDED, null, null, null, null)), json))
                .isInstanceOf(RecordedModel.class);
    }

    // "global" lets Google process a call anywhere, and customers are told the EU (ADR 0038). Checked before any
    // credentials are looked for, through the application's own wiring.
    @Test
    void refusesToStartWithGeminiOutsideANamedLocation() {
        assertThatThrownBy(() -> configuration.analysisModel(
                        with(new Model(Provider.GEMINI, "rechnum", "global", EU, "gemini-3.5-flash-lite")), json))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("global");
    }

    @Test
    void refusesToStartWithGeminiHalfConfigured() {
        for (var incomplete : new Model[] {
            new Model(Provider.GEMINI, null, "eu", EU, "gemini-3.5-flash-lite"),
            new Model(Provider.GEMINI, "rechnum", null, EU, "gemini-3.5-flash-lite"),
            new Model(Provider.GEMINI, "rechnum", "eu", null, "gemini-3.5-flash-lite"),
            new Model(Provider.GEMINI, "rechnum", "eu", EU, null)
        }) {
            assertThatThrownBy(() -> configuration.analysisModel(with(incomplete), json))
                    .isInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("needs project, location, endpoint and name");
        }
    }

    private static RechnumProperties with(Model model) {
        return new RechnumProperties(null, null, null, null, null, new RechnumProperties.Analysis(model));
    }
}
