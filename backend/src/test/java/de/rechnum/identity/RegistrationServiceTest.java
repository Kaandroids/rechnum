package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.crypto.password.PasswordEncoder;

class RegistrationServiceTest {

    private static final Instant NOW = Instant.parse("2026-11-14T12:00:00Z");

    @Test
    void noSessionIsStartedForAnAccountAConcurrentRequestCreatedFirst() {
        var users = mock(UserRepository.class);
        var tokens = mock(RegistrationTokenRepository.class);
        var sessions = mock(SessionService.class);
        given(tokens.findByTokenHash(SecureTokens.hash("token")))
                .willReturn(Optional.of(new RegistrationToken(
                        "anna@example.com", SecureTokens.hash("token"), NOW.plus(1, ChronoUnit.HOURS))));
        given(users.findByEmail("anna@example.com")).willReturn(Optional.empty());
        given(users.saveAndFlush(any(User.class))).willThrow(new DataIntegrityViolationException("users_email_unique"));
        var service = new RegistrationService(
                users,
                tokens,
                sessions,
                mock(PasswordEncoder.class),
                mock(ApplicationEventPublisher.class),
                Clock.fixed(NOW, ZoneOffset.UTC));

        assertThatThrownBy(() -> service.completeRegistration("token", "correct horse battery", PersonName.NONE))
                .isInstanceOf(DataIntegrityViolationException.class);
        verifyNoInteractions(sessions);
    }
}
