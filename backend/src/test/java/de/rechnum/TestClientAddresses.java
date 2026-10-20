package de.rechnum;

import java.util.concurrent.ThreadLocalRandom;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcBuilderCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;

/**
 * Gives every MockMvc request its own client address, so that per-IP rate limits (ADR 0013) do not add up across tests
 * sharing one Redis. Tests of the limits themselves set a fixed address on their requests.
 */
@TestConfiguration(proxyBeanMethods = false)
public class TestClientAddresses {

    @Bean
    MockMvcBuilderCustomizer randomClientAddress() {
        return builder -> builder.defaultRequest(MockMvcRequestBuilders.get("/").with(request -> {
            var random = ThreadLocalRandom.current();
            request.setRemoteAddr(
                    "10.%d.%d.%d".formatted(random.nextInt(256), random.nextInt(256), random.nextInt(256)));
            return request;
        }));
    }
}
