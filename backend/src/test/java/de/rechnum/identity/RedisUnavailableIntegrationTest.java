package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;

import de.rechnum.TestClientAddresses;
import de.rechnum.TestcontainersConfiguration;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.data.redis.RedisConnectionFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.assertj.MockMvcTester;

@SpringBootTest
@AutoConfigureMockMvc
@Import({TestcontainersConfiguration.class, TestClientAddresses.class})
class RedisUnavailableIntegrationTest {

    @Autowired
    private MockMvcTester mvc;

    @Autowired
    private AccessTokens accessTokens;

    @MockitoBean
    private RevokedSessions revokedSessions;

    @Test
    void authenticatedRequestsFailClosed() {
        given(revokedSessions.contains(any())).willThrow(new RedisConnectionFailureException("Redis is down"));
        var accessToken = accessTokens.issue(UUID.randomUUID(), UUID.randomUUID(), null, Instant.now());

        var result = mvc.get()
                .uri("/api/unknown")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + accessToken)
                .exchange();

        assertThat(result).hasStatus(HttpStatus.SERVICE_UNAVAILABLE);
        assertThat(result).hasContentType(MediaType.APPLICATION_PROBLEM_JSON);
        assertThat(result).bodyJson().extractingPath("$.status").isEqualTo(503);
    }
}
