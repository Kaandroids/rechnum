package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.BDDMockito.willThrow;
import static org.mockito.Mockito.mock;

import de.rechnum.ratelimit.RateLimiter;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.mock.web.MockHttpServletRequest;

class RegistrationControllerTest {

    @Test
    void aRegistrationCompletedConcurrentlyForTheSameEmailIsAnInvalidToken() {
        var registration = mock(RegistrationService.class);
        willThrow(new DataIntegrityViolationException("users_email_unique"))
                .given(registration)
                .completeRegistration(anyString(), anyString());
        var controller = new RegistrationController(registration, mock(RateLimiter.class));
        var request = new RegistrationController.CompleteRegistrationRequest("token", "correct horse battery");

        assertThatThrownBy(() -> controller.completeRegistration(request, new MockHttpServletRequest()))
                .isInstanceOf(InvalidTokenException.class);
    }
}
