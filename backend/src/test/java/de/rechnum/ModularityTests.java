package de.rechnum;

import org.junit.jupiter.api.Test;
import org.springframework.modulith.core.ApplicationModules;

/** Enforces the module boundaries of ADR 0001, so they cannot erode unnoticed. */
class ModularityTests {

    @Test
    void verifiesModuleBoundaries() {
        ApplicationModules.of(RechnumApplication.class).verify();
    }
}
