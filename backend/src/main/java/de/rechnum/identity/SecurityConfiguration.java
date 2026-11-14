package de.rechnum.identity;

import java.time.Duration;
import java.util.Map;
import java.util.Set;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.argon2.Argon2PasswordEncoder;
import org.springframework.security.crypto.password.DelegatingPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.server.resource.web.BearerTokenResolver;
import org.springframework.security.oauth2.server.resource.web.DefaultBearerTokenResolver;
import org.springframework.security.oauth2.server.resource.web.authentication.BearerTokenAuthenticationFilter;
import org.springframework.security.web.SecurityFilterChain;
import tools.jackson.databind.json.JsonMapper;

@Configuration
class SecurityConfiguration {

    // Argon2id parameters: the OWASP recommended minimum. Kept in code, not in configuration, so that
    // a deployment cannot weaken password hashing without a reviewed change. Stored hashes carry their
    // own parameters, so raising these values later does not break existing passwords.
    private static final int ARGON2_SALT_LENGTH_BYTES = 16;
    private static final int ARGON2_HASH_LENGTH_BYTES = 32;
    private static final int ARGON2_PARALLELISM = 1;
    private static final int ARGON2_MEMORY_KIB = 19 * 1024;
    private static final int ARGON2_ITERATIONS = 2;

    // Argon2 runs with parallelism 1 and is CPU-bound: more hashes than processors at once only add
    // memory (ADR 0015).
    private static final int MAX_CONCURRENT_HASHES = Runtime.getRuntime().availableProcessors();
    private static final Duration MAX_HASHING_WAIT = Duration.ofSeconds(5);

    static final String[] PUBLIC_ENDPOINTS = {
        "/api/auth/register",
        "/api/auth/registration-preview",
        "/api/auth/complete-registration",
        "/api/auth/login",
        "/api/auth/refresh",
        "/api/auth/request-password-reset",
        "/api/auth/reset-password",
        // The invitee answers through the emailed link; only accepting needs an account (#114).
        "/api/invitations/preview",
        "/api/invitations/register",
        "/api/invitations/decline"
    };

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, RevokedSessions revokedSessions, JsonMapper jsonMapper) {
        return http
                // The API is stateless and the access token travels in a header, not a cookie,
                // so CSRF protection is not needed (ADR 0006).
                .csrf(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .httpBasic(AbstractHttpConfigurer::disable)
                .formLogin(AbstractHttpConfigurer::disable)
                // Our own logout revokes the session (ADR 0010); Spring's default /logout would not.
                .logout(AbstractHttpConfigurer::disable)
                .authorizeHttpRequests(auth -> auth.requestMatchers(HttpMethod.POST, PUBLIC_ENDPOINTS)
                        .permitAll()
                        .requestMatchers("/actuator/health", "/actuator/health/**")
                        .permitAll()
                        // Only served where a profile enables springdoc; elsewhere these paths do not exist.
                        .requestMatchers(
                                "/v3/api-docs",
                                "/v3/api-docs/**",
                                "/v3/api-docs.yaml",
                                "/swagger-ui/**",
                                "/swagger-ui.html")
                        .permitAll()
                        .anyRequest()
                        .authenticated())
                .oauth2ResourceServer(resourceServer -> resourceServer
                        .bearerTokenResolver(publicEndpointsIgnoreBearerTokens())
                        .jwt(Customizer.withDefaults()))
                .addFilterAfter(
                        new RevokedSessionFilter(revokedSessions, jsonMapper), BearerTokenAuthenticationFilter.class)
                .build();
    }

    // A client refreshes because its access token has expired; if it still sends that token, the
    // public endpoints must not reject the request for it.
    private static BearerTokenResolver publicEndpointsIgnoreBearerTokens() {
        var defaultResolver = new DefaultBearerTokenResolver();
        var publicEndpoints = Set.of(PUBLIC_ENDPOINTS);
        return request -> publicEndpoints.contains(request.getRequestURI()) ? null : defaultResolver.resolve(request);
    }

    // The delegating encoder prefixes hashes with {argon2}, so the algorithm can change later as well.
    @Bean
    PasswordEncoder passwordEncoder() {
        var argon2 = new Argon2PasswordEncoder(
                ARGON2_SALT_LENGTH_BYTES,
                ARGON2_HASH_LENGTH_BYTES,
                ARGON2_PARALLELISM,
                ARGON2_MEMORY_KIB,
                ARGON2_ITERATIONS);
        return new BoundedPasswordEncoder(
                new DelegatingPasswordEncoder("argon2", Map.of("argon2", argon2)),
                MAX_CONCURRENT_HASHES,
                MAX_HASHING_WAIT);
    }
}
