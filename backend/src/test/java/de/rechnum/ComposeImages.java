package de.rechnum;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Map;
import org.testcontainers.utility.DockerImageName;
import org.yaml.snakeyaml.Yaml;

/**
 * The container images of local development. Tests run on the same versions, and an update of compose.yaml (Dependabot)
 * is tested by the backend tests.
 */
final class ComposeImages {

    private static final Path COMPOSE_FILE = Path.of("../compose.yaml");

    private ComposeImages() {}

    @SuppressWarnings("unchecked")
    static DockerImageName of(String service) {
        try (var reader = Files.newBufferedReader(COMPOSE_FILE)) {
            Map<String, Object> compose = new Yaml().load(reader);
            var services = (Map<String, Map<String, Object>>) compose.get("services");
            var definition = services.get(service);
            if (definition == null || !(definition.get("image") instanceof String image)) {
                throw new IllegalStateException("No image for service " + service + " in " + COMPOSE_FILE);
            }
            return DockerImageName.parse(image);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }
}
