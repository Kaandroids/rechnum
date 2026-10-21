package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import org.junit.jupiter.api.Test;

class NewPasswordTest {

    private final Validator validator =
            Validation.buildDefaultValidatorFactory().getValidator();

    private record Request(@NewPassword String password) {}

    @Test
    void acceptsTwelveToOneHundredTwentyEightCharacters() {
        assertThat(validator.validate(new Request("a".repeat(12)))).isEmpty();
        assertThat(validator.validate(new Request("a".repeat(128)))).isEmpty();
    }

    @Test
    void rejectsShorterLongerAndMissingPasswords() {
        assertThat(validator.validate(new Request("a".repeat(11)))).isNotEmpty();
        assertThat(validator.validate(new Request("a".repeat(129)))).isNotEmpty();
        assertThat(validator.validate(new Request(null))).isNotEmpty();
    }
}
