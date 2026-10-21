package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Duration;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;

// A broken limit would let the second hash wait for the first forever: fail instead of hanging.
@Timeout(10)
class BoundedPasswordEncoderTest {

    private final CountDownLatch hashing = new CountDownLatch(1);
    private final CountDownLatch release = new CountDownLatch(1);

    // Blocks every hash until the test releases it, so the test controls how many run at once.
    private final PasswordEncoder slowEncoder = new PasswordEncoder() {
        @Override
        public String encode(CharSequence rawPassword) {
            hashing.countDown();
            try {
                release.await();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
            return "hash";
        }

        @Override
        public boolean matches(CharSequence rawPassword, String encodedPassword) {
            return encode(rawPassword).equals(encodedPassword);
        }
    };

    private final BoundedPasswordEncoder encoder = new BoundedPasswordEncoder(slowEncoder, 1, Duration.ofMillis(100));

    @Test
    void rejectsAHashBeyondTheLimitAfterWaiting() throws Exception {
        var first = CompletableFuture.supplyAsync(() -> encoder.encode("first"));
        hashing.await();

        assertThatThrownBy(() -> encoder.matches("second", "hash"))
                .isInstanceOfSatisfying(PasswordHashingBusyException.class, e -> {
                    assertThat(e.getStatusCode()).isEqualTo(HttpStatus.SERVICE_UNAVAILABLE);
                    assertThat(e.getHeaders().getFirst(HttpHeaders.RETRY_AFTER)).isEqualTo("1");
                });

        release.countDown();
        assertThat(first.get()).isEqualTo("hash");
    }

    @Test
    void hashesAgainOnceAPermitIsFree() throws Exception {
        release.countDown();

        assertThat(encoder.encode("first")).isEqualTo("hash");
        assertThat(encoder.matches("second", "hash")).isTrue();
    }
}
