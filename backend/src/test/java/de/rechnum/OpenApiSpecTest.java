package de.rechnum;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.test.web.servlet.assertj.MockMvcTester;

/**
 * Keeps the committed spec in step with the code: API changes show up in review and the frontend client is generated
 * from it (ADR 0002). Run with {@code -Dopenapi.update=true} to rewrite the file.
 */
@SpringBootTest(properties = "springdoc.api-docs.enabled=true")
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class OpenApiSpecTest {

    private static final Path SPEC = Path.of("openapi.yaml");

    @Autowired
    private MockMvcTester mvc;

    @Test
    void committedSpecMatchesTheApi() throws IOException {
        var spec =
                mvc.get().uri("/v3/api-docs.yaml").exchange().getResponse().getContentAsString(StandardCharsets.UTF_8);

        if (Boolean.getBoolean("openapi.update")) {
            Files.writeString(SPEC, spec);
        }

        assertThat(SPEC)
                .as("openapi.yaml is out of date, run ./mvnw test -Dtest=OpenApiSpecTest -Dopenapi.update=true")
                .hasContent(spec);
    }
}
