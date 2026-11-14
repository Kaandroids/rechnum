package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class PersonNamePartTest {

    private final PersonNamePart.Validator validator = new PersonNamePart.Validator();

    private boolean valid(String part) {
        return validator.isValid(part, null);
    }

    @Test
    void acceptsANameUpToTheLimitAfterTrimming() {
        assertThat(valid("A".repeat(PersonName.MAX_LENGTH) + "  ")).isTrue();
        assertThat(valid("A".repeat(PersonName.MAX_LENGTH + 1))).isFalse();
    }

    @Test
    void countsCharactersAsTheDatabaseDoes() {
        // One character for the database, two Java chars.
        assertThat(valid("😀".repeat(PersonName.MAX_LENGTH))).isTrue();
    }

    @Test
    void acceptsANameNotGiven() {
        assertThat(valid(null)).isTrue();
        assertThat(valid("   ")).isTrue();
    }

    @Test
    void rejectsControlCharacters() {
        assertThat(valid("An\u0000na")).isFalse();
        assertThat(valid("Anna\nNeumann")).isFalse();
    }
}
