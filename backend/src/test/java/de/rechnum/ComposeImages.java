package de.rechnum;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.Map;
import org.testcontainers.utility.DockerImageName;
import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.constructor.SafeConstructor;

// The container images of local development: the tests run on the same versions, so an update of
// compose.yaml (Dependabot) is tested by the backend tests.
final class ComposeImages {

    private static final Path COMPOSE_FILE = Path.of("../compose.yaml");

    private static final Map<String, String> IMAGES = read();

    private ComposeImages() {}

    static DockerImageName of(String service) {
        var image = IMAGES.get(service);
        if (image == null) {
            throw new IllegalStateException("No image for service " + service + " in " + COMPOSE_FILE);
        }
        return DockerImageName.parse(image);
    }

    private static Map<String, String> read() {
        Object compose;
        try (var reader = Files.newBufferedReader(COMPOSE_FILE)) {
            compose = new Yaml(new SafeConstructor(new LoaderOptions())).load(reader);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
        var images = new HashMap<String, String>();
        if (compose instanceof Map<?, ?> root && root.get("services") instanceof Map<?, ?> services) {
            services.forEach((name, definition) -> {
                if (definition instanceof Map<?, ?> service && service.get("image") instanceof String image) {
                    images.put(String.valueOf(name), image);
                }
            });
        }
        return images;
    }
}
