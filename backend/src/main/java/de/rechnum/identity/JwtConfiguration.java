package de.rechnum.identity;

import com.nimbusds.jose.jwk.source.ImmutableSecret;
import de.rechnum.RechnumProperties;
import java.util.Base64;
import javax.crypto.SecretKey;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;

// HS256 with one shared secret for now; callers only see JwtEncoder/JwtDecoder, so the switch to
// asymmetric keys (#22) stays local to this class (ADR 0006).
@Configuration
class JwtConfiguration {

    // A HMAC key shorter than the hash output weakens the signature (RFC 7518, section 3.2).
    private static final int MIN_SECRET_BYTES = 32;

    private final SecretKey signingKey;

    JwtConfiguration(RechnumProperties properties) {
        var secret = Base64.getDecoder().decode(properties.jwt().secret());
        if (secret.length < MIN_SECRET_BYTES) {
            throw new IllegalStateException("rechnum.jwt.secret must be at least " + MIN_SECRET_BYTES + " bytes");
        }
        this.signingKey = new SecretKeySpec(secret, "HmacSHA256");
    }

    @Bean
    JwtEncoder jwtEncoder() {
        return new NimbusJwtEncoder(new ImmutableSecret<>(signingKey));
    }

    @Bean
    JwtDecoder jwtDecoder() {
        return NimbusJwtDecoder.withSecretKey(signingKey)
                .macAlgorithm(MacAlgorithm.HS256)
                .build();
    }
}
