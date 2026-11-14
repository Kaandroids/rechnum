package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class PersonNameTest {

    @Test
    void keepsTheNameAsTypedWithoutSurroundingSpaces() {
        assertThat(new PersonName("  Anna ", "\tNeumann\n")).isEqualTo(new PersonName("Anna", "Neumann"));
    }

    @Test
    void countsABlankOrInvisiblePartAsNotGiven() {
        var name = new PersonName("   ", "​﻿");

        assertThat(name.firstName()).isNull();
        assertThat(name.lastName()).isNull();
    }

    @Test
    void keepsInvisibleCharactersInsideAName() {
        // A zero-width non-joiner belongs to some Persian names; only a part made of nothing else is blank.
        assertThat(new PersonName("Mehr‌naz", null).firstName()).isEqualTo("Mehr‌naz");
    }
}
