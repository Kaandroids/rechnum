package de.rechnum.identity;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;

class SpreadsheetSafeTest {

    private final SpreadsheetSafe.Validator validator = new SpreadsheetSafe.Validator();

    private boolean valid(String value) {
        return validator.isValid(value, null);
    }

    // What a spreadsheet runs as a formula (OWASP, CSV injection); the audit log export keeps values as they are.
    @Test
    void rejectsWhatBeginsAsAFormula() {
        assertThat(valid("=HYPERLINK(\"https://example.com\")")).isFalse();
        assertThat(valid("+49 30 1234")).isFalse();
        assertThat(valid("-1+1")).isFalse();
        assertThat(valid("@SUM(A1)")).isFalse();
    }

    // Values are stored stripped: whatever strip() removes in front would leave the formula first.
    @Test
    void judgesTheValueAsItWillBeStored() {
        assertThat(valid("  =1")).isFalse();
        assertThat(valid("\t=1")).isFalse();
        assertThat(valid("\r\n=1")).isFalse();
        assertThat(valid("\u001c=1")).isFalse();
        assertThat(valid("\u00a0=1")).isFalse();
        assertThat(valid("\tAnna")).isTrue();
    }

    @Test
    void acceptsTheseCharactersAnywhereElse() {
        assertThat(valid("Anna-Lena")).isTrue();
        assertThat(valid("anna+rechnum@example.com")).isTrue();
        assertThat(valid("Müller & Söhne GmbH")).isTrue();
    }

    @Test
    void leavesWhatIsNotGivenToOtherRules() {
        assertThat(valid(null)).isTrue();
        assertThat(valid("")).isTrue();
        assertThat(valid("   ")).isTrue();
    }
}
