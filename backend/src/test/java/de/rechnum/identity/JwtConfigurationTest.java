package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThatIllegalStateException;

import de.rechnum.RechnumProperties;
import java.net.URI;
import java.util.Base64;
import org.junit.jupiter.api.Test;

class JwtConfigurationTest {

    @Test
    void rejectsSecretsShorterThan256Bits() {
        var shortSecret = Base64.getEncoder().encodeToString(new byte[31]);
        var properties = new RechnumProperties(
                URI.create("http://localhost:4200"),
                new RechnumProperties.Mail("no-reply@rechnum.test"),
                new RechnumProperties.Jwt(shortSecret),
                new RechnumProperties.RateLimit("unused"),
                new RechnumProperties.Documents("unused", null),
                null);

        assertThatIllegalStateException().isThrownBy(() -> new JwtConfiguration(properties));
    }
}
